// Minimal RFC 6455 WebSocket server side on top of node:http 'upgrade'. No dependencies.
// Binary messages only; text frames are refused (1003). Never throws on garbage input.
import { createHash } from 'node:crypto';

export const MAX_PAYLOAD = 65536;          // hard cap per message (also across fragments)
const MAX_BUFFERED = 1 << 20;              // drop clients that cannot keep up (1 MiB queued)
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const EMPTY = Buffer.alloc(0);

/** Build an unmasked server frame. */
function frame(op, data) {
  const n = data.length, h = n < 126 ? 2 : n < 65536 ? 4 : 10;
  const b = Buffer.allocUnsafe(h + n);
  b[0] = 0x80 | op;
  if (h === 2) b[1] = n;
  else if (h === 4) { b[1] = 126; b.writeUInt16BE(n, 2); }
  else { b[1] = 127; b.writeUInt32BE(0, 2); b.writeUInt32BE(n, 6); }
  b.set(data, h);
  return b;
}

/**
 * Complete the handshake on an upgraded socket. Returns a connection object, or null if the request
 * was not a valid WebSocket upgrade (the socket is then answered with 400 and destroyed).
 * conn: { open, send(Uint8Array), ping(), close(code = 1000), onmessage(Uint8Array), onclose(code) }
 */
export function acceptUpgrade(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  socket.on('error', () => {});
  if (req.method !== 'GET' || !/^websocket$/i.test(req.headers.upgrade || '') || typeof key !== 'string' ||
      !/^[A-Za-z0-9+/]{22}==$/.test(key) || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nSec-WebSocket-Version: 13\r\n\r\n');
    socket.destroy();
    return null;
  }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  socket.setNoDelay(true);
  socket.setTimeout(0);

  let buf = EMPTY;                         // unparsed bytes
  let parts = null, partsLen = 0;          // fragments of the message being reassembled
  const conn = {
    open: true, onmessage: null, onclose: null,
    send(data) {
      if (!conn.open) return;
      if (socket.writableLength > MAX_BUFFERED) return kill(1008);   // hopelessly behind: drop without ceremony
      socket.write(frame(2, data));
    },
    ping() { if (conn.open) socket.write(frame(9, EMPTY)); },
    /** Send a close frame and tear the connection down. */
    close(code = 1000) {
      if (!conn.open) return;
      try { const b = Buffer.alloc(2); b.writeUInt16BE(code); socket.write(frame(8, b)); } catch { /* socket already gone */ }
      socket.end();
      setTimeout(() => socket.destroy(), 2000).unref();
      done(code);
    },
  };
  function done(code) {
    if (!conn.open) return;
    conn.open = false; buf = EMPTY; parts = null;
    try { if (conn.onclose) conn.onclose(code); } catch { /* handler bugs must not escape */ }
  }
  function kill(code) { socket.destroy(); done(code); }

  function feed(chunk) {
    if (!conn.open) return;
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (conn.open) {
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1], op = b0 & 15, fin = b0 & 0x80;
      let n = b1 & 127, h = 2;
      // reserved bits, unmasked client frames and oversized/fragmented control frames are protocol errors
      if (b0 & 0x70 || !(b1 & 0x80) || (op > 7 && (n > 125 || !fin))) return conn.close(1002);
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); h = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = buf.readUInt32BE(2) ? Infinity : buf.readUInt32BE(6); h = 10; }
      if (n + partsLen > MAX_PAYLOAD) return conn.close(1009);
      if (buf.length < h + 4 + n) return;
      const data = new Uint8Array(n), s = h + 4;
      for (let i = 0; i < n; i++) data[i] = buf[s + i] ^ buf[h + (i & 3)];
      buf = buf.subarray(s + n);
      if (op === 8) return conn.close(1000);
      if (op === 9) { socket.write(frame(10, data)); continue; }
      if (op === 10) continue;
      if (op === 1) return conn.close(1003);                       // text is not part of this protocol
      if (op > 2 || (op === 0) === !parts) return conn.close(1002); // unknown opcode / bad continuation
      if (!parts) parts = [];
      parts.push(data); partsLen += n;
      if (!fin) continue;
      let msg = data;
      if (parts.length > 1) { msg = new Uint8Array(partsLen); let o = 0; for (const p of parts) { msg.set(p, o); o += p.length; } }
      parts = null; partsLen = 0;
      try { if (conn.onmessage) conn.onmessage(msg); } catch { /* handler bugs must not escape */ }
    }
  }
  socket.on('data', (c) => { try { feed(c); } catch { kill(1011); } });
  socket.on('close', () => done(1006));
  socket.on('drain', () => {});
  if (head && head.length) process.nextTick(() => { try { feed(head); } catch { kill(1011); } });
  return conn;
}
