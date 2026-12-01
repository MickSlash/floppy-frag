// Tiny WebGL renderer: one lit/fogged shader for all solid geometry (vertex colours + procedural
// panel lines instead of textures), a sky shader, and a batched quad shader for particles and beams.
// Shaders are GLSL ES 1.00 so the same code runs on WebGL 2 and falls back to WebGL 1.

export const FLOATS = 14; // pos3 normal3 colour4(a = emissive) uv2 faceSize2

const VS = `
attribute vec3 aP;attribute vec3 aN;attribute vec4 aC;attribute vec4 aU;
uniform mat4 uM,uVP;
varying vec4 vC;varying vec3 vN;varying vec4 vU;varying vec3 vW;varying float vD;
void main(){
vec4 w=uM*vec4(aP,1.);vW=w.xyz;vN=mat3(uM)*aN;vC=aC;vU=aU;
gl_Position=uVP*w;vD=gl_Position.w;}`;
const FS = `
precision mediump float;
varying vec4 vC;varying vec3 vN;varying vec4 vU;varying vec3 vW;varying float vD;
uniform vec4 uT;uniform vec3 uFog,uSun;uniform vec4 uL;uniform float uA;
void main(){
vec3 n=normalize(vN);
float d=max(dot(n,uSun),0.);
float l=uL.x+uL.y*d+uL.z*(n.y*.5+.5);
vec3 c=vC.rgb*uT.rgb;
if(vU.z>0.){
float e=min(min(vU.x,vU.z-vU.x),min(vU.y,vU.w-vU.y));
c*=.72+.28*smoothstep(0.,.07,e);
vec2 g=abs(fract(vU.xy*.5)-.5);
c*=.94+.06*smoothstep(0.,.03,min(g.x,g.y));
}
c=mix(c*l,c*1.25,vC.a)+uT.a;
float f=clamp(vD*uL.w,0.,1.);
gl_FragColor=vec4(mix(c,uFog,f*f),uA);}`;
const SKY_VS = `attribute vec2 aP;varying vec2 vP;void main(){vP=aP;gl_Position=vec4(aP,.9999,1.);}`;
const SKY_FS = `
precision mediump float;
varying vec2 vP;uniform vec3 uR,uU,uF,uTop,uFog;uniform vec2 uK;uniform float uS;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
void main(){
vec3 d=normalize(uF+uR*vP.x*uK.x+uU*vP.y*uK.y);
vec3 c=mix(uFog,uTop,smoothstep(-.05,.6,d.y));
if(uS>0.){vec2 g=floor(d.xz/(abs(d.y)+.25)*40.);float s=h(g);c+=step(.992,s)*smoothstep(0.,.3,d.y)*uS;}
c=mix(c,uFog*.75,smoothstep(0.,-.5,d.y));
gl_FragColor=vec4(c,1.);}`;
const Q_VS = `
attribute vec3 aP;attribute vec2 aU;attribute vec4 aC;uniform mat4 uVP;varying vec2 vU;varying vec4 vC;
void main(){vU=aU;vC=aC;gl_Position=uVP*vec4(aP,1.);}`;
const Q_FS = `
precision mediump float;varying vec2 vU;varying vec4 vC;
void main(){float r=length(vU);float a=vU.x>1.5?1.:smoothstep(1.,.35,r);gl_FragColor=vec4(vC.rgb,vC.a*a);}`;

export function createGL(canvas) {
  const opts = { antialias: false, alpha: false, powerPreference: 'high-performance', stencil: false };
  let gl = canvas.getContext('webgl2', opts), v = 2;
  if (!gl) { gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts); v = 1; }
  if (!gl) return null;
  const prog = (vs, fs, attrs) => {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    attrs.forEach((a, i) => gl.bindAttribLocation(p, i, a));
    gl.linkProgram(p);
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  };
  const main = prog(VS, FS, ['aP', 'aN', 'aC', 'aU']);
  const sky = prog(SKY_VS, SKY_FS, ['aP']);
  const quad = prog(Q_VS, Q_FS, ['aP', 'aU', 'aC']);
  const tri = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, tri);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const qbuf = gl.createBuffer();
  const R = {
    gl, version: v, canvas, draws: 0, tris: 0, main, vp: new Float32Array(16),
    /** Upload a Float32Array of FLOATS-wide vertices. */
    mesh(data, dynamic) {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      return { b, n: data.length / FLOATS };
    },
    free(m) { if (m) gl.deleteBuffer(m.b); },
    begin(env) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(true);
      R.draws = 0; R.tris = 0; R.env = env;
    },
    sky(cam, env) {
      gl.useProgram(sky.p);
      gl.depthMask(false); gl.disable(gl.DEPTH_TEST);
      gl.bindBuffer(gl.ARRAY_BUFFER, tri);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2); gl.disableVertexAttribArray(3);
      gl.uniform3fv(sky.u.uR, cam.right); gl.uniform3fv(sky.u.uU, cam.up); gl.uniform3fv(sky.u.uF, cam.fwd);
      gl.uniform3fv(sky.u.uTop, env.sky); gl.uniform3fv(sky.u.uFog, env.fog);
      gl.uniform2f(sky.u.uK, cam.tan * cam.aspect, cam.tan); gl.uniform1f(sky.u.uS, env.stars);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true); gl.enable(gl.DEPTH_TEST);
      R.draws++;
    },
    /** Select the solid shader and set per-frame uniforms. */
    solid(vp) {
      const u = main.u, env = R.env;
      gl.useProgram(main.p);
      gl.uniformMatrix4fv(u.uVP, false, vp);
      gl.uniform3fv(u.uFog, env.fog); gl.uniform3fv(u.uSun, env.sunDir);
      gl.uniform4f(u.uL, env.amb, env.sun, env.hemi, env.fogK);
      gl.uniform1f(u.uA, 1);
      for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
      R.bound = null;
    },
    /** Draw a mesh with a model matrix and tint [r,g,b,flash]. */
    draw(m, model, tint, alpha) {
      const u = main.u;
      if (R.bound !== m) {
        gl.bindBuffer(gl.ARRAY_BUFFER, m.b);
        const s = FLOATS * 4;
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, s, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, s, 12);
        gl.vertexAttribPointer(2, 4, gl.FLOAT, false, s, 24); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, s, 40);
        R.bound = m;
      }
      gl.uniformMatrix4fv(u.uM, false, model);
      gl.uniform4fv(u.uT, tint || WHITE);
      if (alpha != null) gl.uniform1f(u.uA, alpha);
      gl.drawArrays(gl.TRIANGLES, 0, m.n);
      R.draws++; R.tris += m.n / 3;
    },
    blend(mode) { // 0 off, 1 alpha, 2 additive
      if (!mode) { gl.disable(gl.BLEND); gl.depthMask(true); return; }
      gl.enable(gl.BLEND); gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, mode === 2 ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
    },
    cull(on) { if (on) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE); },
    clearDepth() { gl.clear(gl.DEPTH_BUFFER_BIT); },
    /** Draw a batch of quads: Float32Array of (pos3, uv2, rgba4) x 6 vertices each. */
    quads(data, count, vp, additive) {
      if (!count) return;
      gl.useProgram(quad.p);
      gl.uniformMatrix4fv(quad.u.uVP, false, vp);
      gl.bindBuffer(gl.ARRAY_BUFFER, qbuf);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * 54), gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.enableVertexAttribArray(2); gl.disableVertexAttribArray(3);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 36, 12); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 36, 20);
      R.blend(additive ? 2 : 1); gl.disable(gl.CULL_FACE);
      gl.drawArrays(gl.TRIANGLES, 0, count * 6);
      gl.enable(gl.CULL_FACE); R.blend(0);
      R.draws++; R.tris += count * 2; R.bound = null;
    },
  };
  return R;
}
const WHITE = new Float32Array([1, 1, 1, 0]);

// ---------------------------------------------------------------- matrices (column-major)

export const m4 = () => { const m = new Float32Array(16); m[0] = m[5] = m[10] = m[15] = 1; return m; };
export function mul(o, a, b) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return o;
}
/**
 * Model matrix: translate, then yaw (around Y, 0 = facing +X toward +Z), pitch (nose up), roll, then scale.
 * Local axes: +X forward, +Y up, +Z right.
 */
export function trs(o, x, y, z, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = sx, sz = sx) {
  const cy = Math.cos(yaw), sn = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  // forward, up, right basis after yaw/pitch/roll
  const fx = cy * cp, fy = sp, fz = sn * cp;
  const rx0 = -sn, rz0 = cy;                         // right before roll
  const ux0 = -cy * sp, uy0 = cp, uz0 = -sn * sp;    // up before roll
  const rx = rx0 * cr + ux0 * sr, ry = uy0 * sr, rz = rz0 * cr + uz0 * sr;
  const ux = ux0 * cr - rx0 * sr, uy = uy0 * cr, uz = uz0 * cr - rz0 * sr;
  o[0] = fx * sx; o[1] = fy * sx; o[2] = fz * sx; o[3] = 0;
  o[4] = ux * sy; o[5] = uy * sy; o[6] = uz * sy; o[7] = 0;
  o[8] = rx * sz; o[9] = ry * sz; o[10] = rz * sz; o[11] = 0;
  o[12] = x; o[13] = y; o[14] = z; o[15] = 1;
  return o;
}
/** Camera: fills cam.vp (and basis vectors) from position, yaw, pitch, roll, vertical fov (radians). */
export function camera(cam, x, y, z, yaw, pitch, roll, fov, aspect, near = 0.06, far = 400) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const f = (cam.fwd = cam.fwd || new Float32Array(3)), r = (cam.right = cam.right || new Float32Array(3)), u = (cam.up = cam.up || new Float32Array(3));
  f[0] = cy * cp; f[1] = sp; f[2] = sy * cp;
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const rx = -sy, rz = cy, ux = -cy * sp, uy = cp, uz = -sy * sp;
  r[0] = rx * cr + ux * sr; r[1] = uy * sr; r[2] = rz * cr + uz * sr;
  u[0] = ux * cr - rx * sr; u[1] = uy * cr; u[2] = uz * cr - rz * sr;
  const t = Math.tan(fov / 2), v = (cam.view = cam.view || new Float32Array(16)), p = (cam.proj = cam.proj || new Float32Array(16));
  v[0] = r[0]; v[4] = r[1]; v[8] = r[2]; v[12] = -(r[0] * x + r[1] * y + r[2] * z);
  v[1] = u[0]; v[5] = u[1]; v[9] = u[2]; v[13] = -(u[0] * x + u[1] * y + u[2] * z);
  v[2] = -f[0]; v[6] = -f[1]; v[10] = -f[2]; v[14] = f[0] * x + f[1] * y + f[2] * z;
  v[3] = v[7] = v[11] = 0; v[15] = 1;
  p.fill(0);
  if (cam.ortho) {           // top-down / editor view: cam.ortho = half height in metres
    const h = cam.ortho, w = h * aspect;
    p[0] = 1 / w; p[5] = 1 / h; p[10] = -2 / (far - near); p[14] = -(far + near) / (far - near); p[15] = 1;
  } else {
    p[0] = 1 / (t * aspect); p[5] = 1 / t; p[10] = -(far + near) / (far - near); p[11] = -1; p[14] = -2 * far * near / (far - near);
  }
  cam.vp = mul(cam.vp || new Float32Array(16), p, v);
  cam.x = x; cam.y = y; cam.z = z; cam.tan = t; cam.aspect = aspect;
  return cam;
}
/** World point -> screen (0..1, y down). Returns false when behind the camera. */
export function project(cam, x, y, z, out) {
  const m = cam.vp, w = m[3] * x + m[7] * y + m[11] * z + m[15];
  if (w <= 0.01) return false;
  out[0] = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5;
  out[1] = 0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5;
  out[2] = w;
  return true;
}

// ---------------------------------------------------------------- procedural mesh builder

const hex = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
export function hsl(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0), f(8), f(4)];
}
export const rgb = (c) => (typeof c === 'number' ? hex(c) : c);

/** Accumulates triangles; every primitive is flat shaded and can be transformed by a matrix. */
export class MB {
  constructor() { this.d = []; this.m = null; }
  /** Set the transform applied to subsequent primitives (or null). */
  at(m) { this.m = m; return this; }
  v(x, y, z, nx, ny, nz, c, e, u, w, fw, fh) {
    const m = this.m;
    if (m) {
      const X = m[0] * x + m[4] * y + m[8] * z + m[12], Y = m[1] * x + m[5] * y + m[9] * z + m[13], Z = m[2] * x + m[6] * y + m[10] * z + m[14];
      const NX = m[0] * nx + m[4] * ny + m[8] * nz, NY = m[1] * nx + m[5] * ny + m[9] * nz, NZ = m[2] * nx + m[6] * ny + m[10] * nz;
      const l = Math.hypot(NX, NY, NZ) || 1;
      x = X; y = Y; z = Z; nx = NX / l; ny = NY / l; nz = NZ / l;
    }
    this.d.push(x, y, z, nx, ny, nz, c[0], c[1], c[2], e, u, w, fw, fh);
  }
  /** Quad a-b-c-d (counter-clockwise seen from the front). fw/fh > 0 enables edge lines in the shader. */
  quad(a, b, c, d, col, e = 0, fw = 0, fh = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const P = [[a, 0, 0], [b, fw, 0], [c, fw, fh], [a, 0, 0], [c, fw, fh], [d, 0, fh]];
    for (const [p, u, w] of P) this.v(p[0], p[1], p[2], nx, ny, nz, col, e, u, w, fw, fh);
    return this;
  }
  tri(a, b, c, col, e = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    for (const p of [a, b, c]) this.v(p[0], p[1], p[2], nx / l, ny / l, nz / l, col, e, 0, 0, 0, 0);
    return this;
  }
  /** Box from min corner + size. lines: draw panel/edge lines (world geometry). skip: bitmask of faces to omit (1 = bottom). */
  box(x, y, z, sx, sy, sz, col, e = 0, lines = false, skip = 0) {
    col = rgb(col);
    const X = x + sx, Y = y + sy, Z = z + sz, L = lines ? 1 : 0;
    const top = col, side = [col[0] * 0.9, col[1] * 0.9, col[2] * 0.9];
    this.quad([x, Y, Z], [X, Y, Z], [X, Y, z], [x, Y, z], top, e, sx * L, sz * L);
    if (!(skip & 1)) this.quad([x, y, z], [X, y, z], [X, y, Z], [x, y, Z], side, e, sx * L, sz * L);
    this.quad([x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z], side, e, sx * L, sy * L);
    this.quad([X, y, z], [x, y, z], [x, Y, z], [X, Y, z], side, e, sx * L, sy * L);
    this.quad([X, y, Z], [X, y, z], [X, Y, z], [X, Y, Z], side, e, sz * L, sy * L);
    this.quad([x, y, z], [x, y, Z], [x, Y, Z], [x, Y, z], side, e, sz * L, sy * L);
    return this;
  }
  /** Box centred on (cx,cy,cz). */
  cbox(cx, cy, cz, sx, sy, sz, col, e) { return this.box(cx - sx / 2, cy - sy / 2, cz - sz / 2, sx, sy, sz, col, e); }
  /** Wedge filling a box, rising toward dir (0=+x 1=+z 2=-x 3=-z). */
  ramp(x, y, z, sx, sy, sz, dir, col, lines) {
    col = rgb(col);
    const X = x + sx, Y = y + sy, Z = z + sz, side = [col[0] * 0.88, col[1] * 0.88, col[2] * 0.88];
    // corner heights: [x z], [X z], [X Z], [x Z]
    const h = [dir === 2 || dir === 3 ? Y : y, dir === 0 || dir === 3 ? Y : y, dir === 0 || dir === 1 ? Y : y, dir === 2 || dir === 1 ? Y : y];
    const len = Math.hypot(dir & 1 ? sz : sx, sy), L = lines ? 1 : 0;
    this.quad([x, h[3], Z], [X, h[2], Z], [X, h[1], z], [x, h[0], z], col, 0, (dir & 1 ? sx : len) * L, (dir & 1 ? len : sz) * L);
    this.quad([x, y, z], [X, y, z], [X, y, Z], [x, y, Z], side);
    const wall = (a, b, ha, hb) => {
      if (ha > y && hb > y) this.quad([a[0], y, a[1]], [b[0], y, b[1]], [b[0], hb, b[1]], [a[0], ha, a[1]], side, 0, L * Math.hypot(b[0] - a[0], b[1] - a[1]), L * sy);
      else if (ha > y) this.tri([a[0], y, a[1]], [b[0], y, b[1]], [a[0], ha, a[1]], side);
      else if (hb > y) this.tri([a[0], y, a[1]], [b[0], y, b[1]], [b[0], hb, b[1]], side);
    };
    wall([x, Z], [X, Z], h[3], h[2]); wall([X, z], [x, z], h[1], h[0]); wall([X, Z], [X, z], h[2], h[1]); wall([x, z], [x, Z], h[0], h[3]);
    return this;
  }
  /** Cylinder / cone / prism along an axis ('x','y','z') centred at c. r1 = radius at the far end (0 = cone). */
  cyl(cx, cy, cz, r0, r1, len, n, col, e = 0, axis = 'y') {
    col = rgb(col);
    const P = (a, r, t) => {
      const c = Math.cos(a) * r, s = Math.sin(a) * r;
      return axis === 'y' ? [cx + c, cy + t, cz + s] : axis === 'x' ? [cx + t, cy + c, cz - s] : [cx + s, cy + c, cz + t];
    };
    const h = len / 2, cap = [col[0] * 0.85, col[1] * 0.85, col[2] * 0.85];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832;
      const p0 = P(a, r0, -h), p1 = P(b, r0, -h), q0 = P(a, r1, h), q1 = P(b, r1, h);
      if (r1 > 0) this.quad(p1, p0, q0, q1, col, e); else this.tri(p1, p0, q0, col, e);
      this.tri(P(0, 0, -h), p0, p1, cap, e);
      if (r1 > 0) this.tri(P(0, 0, h), q1, q0, cap, e);
    }
    return this;
  }
  /** Low-poly ball (two rings + poles). */
  ball(cx, cy, cz, rx, ry, rz, col, e = 0, n = 8) {
    col = rgb(col);
    const R = [[0, 1], [0.75, 0.62], [1, 0], [0.75, -0.62], [0, -1]];
    for (let j = 0; j < 4; j++) for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832;
      const p = (k, t) => [cx + Math.cos(t) * R[k][0] * rx, cy + R[k][1] * ry, cz + Math.sin(t) * R[k][0] * rz];
      const k = 0.82 + 0.18 * (1 - j / 3), c = [col[0] * k, col[1] * k, col[2] * k];
      if (j === 0) this.tri(p(0, a), p(1, b), p(1, a), c, e);
      else if (j === 3) this.tri(p(3, a), p(3, b), p(4, a), c, e);
      else this.quad(p(j, a), p(j, b), p(j + 1, b), p(j + 1, a), c, e);
    }
    return this;
  }
  /** Add point lights into vertex colours (cheap baked lighting for static geometry). */
  bake(lights, pal) {
    const d = this.d;
    for (let i = 0; i < d.length; i += FLOATS) {
      let r = 0, g = 0, b = 0;
      for (const L of lights) {
        const dx = L.x - d[i], dy = L.y - d[i + 1], dz = L.z - d[i + 2], dist = Math.hypot(dx, dy, dz);
        if (dist >= L.r) continue;
        const ndl = Math.max(0.25, (dx * d[i + 3] + dy * d[i + 4] + dz * d[i + 5]) / (dist || 1));
        const k = (1 - dist / L.r) ** 2 * ndl * 0.9, c = rgb(pal[L.col]);
        r += c[0] * k; g += c[1] * k; b += c[2] * k;
      }
      d[i + 6] *= 1 + r * 1.6; d[i + 7] *= 1 + g * 1.6; d[i + 8] *= 1 + b * 1.6;
      d[i + 6] += r * 0.12; d[i + 7] += g * 0.12; d[i + 8] += b * 0.12;
    }
    return this;
  }
  data() { return new Float32Array(this.d); }
}
