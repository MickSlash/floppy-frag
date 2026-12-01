# Deploying the FLOPPY FRAG server

The server is one Node.js process with no npm dependencies. It serves the game page over HTTP and the
multiplayer protocol over WebSocket **on the same port**. Requirements: Node.js 20 or newer (developed and
tested on Node 24).

## 1. Running it

From a source checkout:

```sh
node src/server/server.js                 # http://localhost:8080
node src/server/server.js --dev           # re-reads the client HTML on every request
```

From a build (`npm run build` produces `dist/server.js` and `dist/index.html`; those two files are all you need
on the target machine):

```sh
node dist/server.js --port 8080
```

### Options

| flag | env | default | meaning |
|---|---|---|---|
| `--port <n>` | `PORT` | 8080 | TCP port (HTTP + WebSocket) |
| `--host <addr>` | | `0.0.0.0` | bind address; use `127.0.0.1` when only a local reverse proxy should reach it |
| `--client <path>` | | see below | path of the client HTML file |
| `--trust-proxy` | | off | take the client address from `X-Forwarded-For` (rightmost entry). **Only** behind your own reverse proxy |
| `--max-per-ip <n>` | `MAX_PER_IP` | 8 | simultaneous WebSocket connections per client address |
| `--dev` | | off | do not cache the client HTML |

Client HTML lookup when `--client` is not given: `index.html` next to the script being run, then
`dist/index.html` in the current directory. If no file is found `GET /` answers 404 and the server still works
as a pure game server.

### HTTP endpoints

- `GET /` — the game (HTML, gzip when accepted, `Cache-Control: no-cache`).
- `GET /health` — JSON `{"rooms":1,"lobbies":1,"players":3,"tickMs":0.21,"uptime":1234}`:
  matches running, lobbies, connected players, CPU milliseconds spent on all matches per 60 Hz simulation tick
  (exponential average), uptime in seconds.
- Everything else: 404. A WebSocket upgrade is accepted on any path.

### Built-in limits

500 connections in total, 8 per client address, 100 lobbies, 16 humans per lobby, 64 KiB per message,
150 messages/s per connection. See `docs/PROTOCOL.md`, section 10. Several players behind one NAT (LAN party,
school, office) share an address: raise `--max-per-ip` for them. Behind a reverse proxy **without**
`--trust-proxy` every player appears to come from the proxy, and the ninth connection is refused.

### systemd

`/etc/systemd/system/floppy-frag.service`:

```ini
[Unit]
Description=FLOPPY FRAG game server
After=network-online.target
Wants=network-online.target

[Service]
User=floppy
Group=floppy
WorkingDirectory=/opt/floppy-frag
ExecStart=/usr/bin/node /opt/floppy-frag/dist/server.js --host 127.0.0.1 --port 8080 --trust-proxy
Restart=always
RestartSec=2
Environment=NODE_ENV=production
# hardening
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```sh
sudo useradd --system --home /opt/floppy-frag --shell /usr/sbin/nologin floppy
sudo mkdir -p /opt/floppy-frag/dist && sudo cp dist/server.js dist/index.html /opt/floppy-frag/dist/
sudo systemctl daemon-reload && sudo systemctl enable --now floppy-frag
curl http://127.0.0.1:8080/health
journalctl -u floppy-frag -f
```

Drop `--host 127.0.0.1 --trust-proxy` if the server is exposed directly without a proxy. Restarting the process
ends all running matches; clients reconnect and land in the menu.

## 2. Docker

The `Dockerfile` in the repository root copies `dist/` into `node:24-alpine` and runs `node dist/server.js`.

```sh
npm run build
docker build -t floppy-frag .
docker run -d --name floppy-frag --restart unless-stopped -p 8080:8080 floppy-frag
curl http://localhost:8080/health
```

Arguments after the image name replace the default command, so pass the full command to add flags:

```sh
docker run -d -p 127.0.0.1:8080:8080 floppy-frag node dist/server.js --trust-proxy --max-per-ip 16
```

Docker's default bridge network rewrites source addresses in some setups (rootless Docker, Docker Desktop):
if all players show up with the same address, either put a reverse proxy in front and use `--trust-proxy`,
or raise `--max-per-ip`.

`docker-compose.yml` with Caddy for automatic HTTPS:

```yaml
services:
  game:
    build: .
    command: ["node", "dist/server.js", "--trust-proxy"]
    restart: unless-stopped
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
volumes:
  caddy_data:
```

with `reverse_proxy game:8080` in the Caddyfile below.

## 3. HTTPS / WSS behind a reverse proxy

Browsers refuse `ws://` from a page loaded over `https://`, so on the public internet put a TLS-terminating
proxy in front. The client is expected to connect back to the host it was loaded from, using `wss://` when the
page is HTTPS, so no client configuration should be needed. The proxy must:

- forward the WebSocket upgrade (`Upgrade` / `Connection` headers, HTTP/1.1 to the backend);
- not buffer and not close idle tunnels too early (the server pings every 15 s, so any timeout of 60 s or more
  is safe);
- pass the client address in `X-Forwarded-For`, and the server must run with `--trust-proxy`.

With `--trust-proxy` the server uses the **rightmost** address in `X-Forwarded-For`, i.e. the one appended by
the proxy directly in front of it; values sent by the client itself are ignored. Never use the flag when the
server is reachable directly, or anyone can forge their address and dodge the per-IP limit. With two proxy
layers (for example a CDN in front of nginx) make the inner proxy write the real client address as the last
entry (nginx: `real_ip_header` + `set_real_ip_from`).

### nginx

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    server_name frag.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    http2 on;
    server_name frag.example.com;

    ssl_certificate     /etc/letsencrypt/live/frag.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/frag.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
        proxy_buffering off;
    }
}
```

(`http2 on;` needs nginx 1.25.1+; on older versions write `listen 443 ssl http2;`.)
Certificates: `certbot --nginx -d frag.example.com`.

### Caddy

Caddy obtains and renews certificates by itself and proxies WebSockets without extra directives.
`Caddyfile`:

```caddyfile
frag.example.com {
    encode gzip
    reverse_proxy 127.0.0.1:8080 {
        # replace whatever the client sent with the address Caddy sees
        header_up X-Forwarded-For {remote_host}
        flush_interval -1
    }
}
```

Run the game server with `--host 127.0.0.1 --trust-proxy`. In the docker-compose setup above use
`reverse_proxy game:8080 { ... }` instead.

### Checking the proxy

```sh
curl -s https://frag.example.com/health
curl -si -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
     -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' --http1.1 https://frag.example.com/ | head -5
```

The second command must print `HTTP/1.1 101 Switching Protocols` with
`Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=`.

## 4. Hosting at home

1. Start the server on a machine in your LAN: `node dist/server.js`. Friends on the same network open
   `http://<lan-ip>:8080/` (find the address with `ipconfig` on Windows, `ip addr` on Linux).
2. For friends on the internet, forward a TCP port on your router to that machine (external 8080 → internal
   `<lan-ip>:8080`), allow the port in the machine's firewall (Windows asks on first start; Linux:
   `sudo ufw allow 8080/tcp`), and share `http://<public-ip>:8080/`. Only TCP is used; there is no UDP.
3. Plain `http://` + `ws://` works for this. Some browser features are restricted on non-HTTPS pages other
   than `localhost`; if something is missing, use a domain with one of the proxy setups above (a dynamic-DNS
   name works with Caddy as long as ports 80 and 443 are forwarded to it).
4. If your provider uses carrier-grade NAT (the router's WAN address differs from what a "what is my IP" site
   shows) port forwarding cannot work. Use a small VPS, or a tunnel service that supports WebSockets; when the
   tunnel terminates on your machine all players arrive from one address, so raise `--max-per-ip`.
5. Several people playing from the same household through the public address share one IP: 8 connections are
   allowed by default.

## 5. Resources: what to expect and what to measure

No benchmark figures are given here on purpose: they depend on the CPU, the map and the number of bots.
Measure on the machine you deploy to.

- **CPU** is the limiting resource. The simulation runs at 60 ticks/s per match and all matches run on **one
  thread** (one core). Bots cost more than humans (path finding and aiming), large custom maps cost more than
  small ones. Watch `tickMs` in `/health`: it is the CPU time used per 16.67 ms tick by all matches together.
  As a rule of thumb keep it below about half of that budget; when it approaches 16.67 the simulation starts
  running behind real time and every player sees rubber-banding. The same figure is sent to clients in every
  `PONG` (in microseconds).
- **Scaling out**: to use more cores or serve more players than one core handles, run several server
  processes on different ports (or containers) and send players to them by different host names or paths.
  Lobbies live inside one process; there is no shared state between processes.
- **Memory**: a match holds the map collision data, navigation graph and a short position history per player.
  Watch the process RSS (`ps`, `docker stats`, `systemctl status`) while your expected number of matches is
  running.
- **Bandwidth**: each player receives 20 snapshots per second, delta-compressed, and sends about 60 small
  input messages per second. The size depends on how many players are visible and moving and on how much is
  exploding. Measure with the browser dev tools (Network → WS → frame sizes) or `iftop`/`nload` on the server
  during a full match and multiply by your player count.
- **Latency**: the game is playable with moderate latency thanks to client prediction and lag compensation
  (hits are rewound by up to 300 ms). Host close to your players. Every player's ping is part of the lobby state and of the snapshots.
- **Monitoring**: poll `/health` (the Docker image has a `HEALTHCHECK` doing exactly that). Useful alerts:
  the endpoint not answering, and `tickMs` staying high.

## 6. Troubleshooting

| symptom | likely cause |
|---|---|
| page loads, "connecting…" forever, behind a proxy | proxy does not forward `Upgrade`/`Connection` headers, or page is HTTPS and the proxy has no WebSocket route |
| some players cannot connect when many are online | per-IP limit reached: proxy without `--trust-proxy`, or many players behind one NAT → `--max-per-ip` |
| disconnects after exactly N seconds of idling in a lobby | proxy idle timeout shorter than 15 s |
| `GET /` returns 404 "client not built" | `index.html` not found: build the project or pass `--client` |
| `EADDRINUSE` on start | another process uses the port: change `--port` |
