// Terrain core: height fields, cutting, tiling, mesh building, STL/ZIP writing.
// No DOM or three.js here, so the same code runs in the browser and in Node tests.
//
// Conventions
//   A height field is {rows, cols, step, z}: z[r*cols + c] in mm, r along the length (X),
//   c along the width (Y), `step` mm between samples.
//   A cut is a rectangle on the (scaled) source: centre (cx, cy), length L, width W,
//   rotation theta (rad), split into nx * ny tiles.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Random terrain: sum of plane waves with wavelengths between lmin and lmax.
// Amplitude ~ wavelength^alpha, then the field is normalised to RMS height `sq`.
export function randomField({ length, width, step = 0.5, lmin = 8, lmax = 60, alpha = 1, sq = 4, seed = 1, waves = 160 }) {
  const rows = Math.round(length / step) + 1, cols = Math.round(width / step) + 1;
  const z = new Float32Array(rows * cols);
  const rnd = mulberry32(seed);
  const cosx = new Float32Array(rows), sinx = new Float32Array(rows);
  for (let k = 0; k < waves; k++) {
    const lam = lmin * Math.pow(lmax / lmin, rnd());
    const dir = rnd() * 2 * Math.PI, ph = rnd() * 2 * Math.PI;
    const amp = Math.pow(lam, alpha);
    const kx = (2 * Math.PI / lam) * Math.cos(dir) * step, ky = (2 * Math.PI / lam) * Math.sin(dir) * step;
    for (let r = 0; r < rows; r++) { cosx[r] = Math.cos(kx * r + ph); sinx[r] = Math.sin(kx * r + ph); }
    for (let c = 0; c < cols; c++) {
      const cy = Math.cos(ky * c) * amp, sy = Math.sin(ky * c) * amp;
      // cos(a + b) = cos a cos b - sin a sin b
      for (let r = 0, i = c; r < rows; r++, i += cols) z[i] += cosx[r] * cy - sinx[r] * sy;
    }
  }
  let m = 0; for (let i = 0; i < z.length; i++) m += z[i]; m /= z.length;
  let v = 0; for (let i = 0; i < z.length; i++) { z[i] -= m; v += z[i] * z[i]; }
  const g = sq / Math.sqrt(v / z.length);
  let mn = Infinity; for (let i = 0; i < z.length; i++) { z[i] *= g; if (z[i] < mn) mn = z[i]; }
  for (let i = 0; i < z.length; i++) z[i] -= mn;
  return { rows, cols, step, z };
}

export function decodeReference(meta, b64) {
  const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  const z = new Float32Array(meta.rows * meta.cols);
  for (let i = 0; i < z.length; i++) z[i] = ((bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8)) / 65535) * meta.pv;
  return { rows: meta.rows, cols: meta.cols, step: meta.step, z };
}

// Minimal .npy reader (2-D, little-endian float32/float64, C order).
export function parseNpy(buf, step) {
  const u8 = new Uint8Array(buf);
  if (u8[0] !== 0x93 || String.fromCharCode(...u8.slice(1, 6)) !== 'NUMPY') throw new Error('Not a .npy file');
  const major = u8[6];
  const dv = new DataView(buf);
  const hlen = major === 1 ? dv.getUint16(8, true) : dv.getUint32(8, true);
  const off = (major === 1 ? 10 : 12) + hlen;
  const hdr = new TextDecoder().decode(u8.slice(off - hlen, off));
  const descr = /'descr':\s*'([^']+)'/.exec(hdr)[1];
  if (/'fortran_order':\s*True/.test(hdr)) throw new Error('Fortran-order arrays are not supported');
  const shape = /'shape':\s*\(([^)]*)\)/.exec(hdr)[1].split(',').map(s => s.trim()).filter(Boolean).map(Number);
  if (shape.length !== 2) throw new Error('Expected a 2-D array (rows = length, cols = width)');
  const n = shape[0] * shape[1];
  let src;
  if (descr === '<f4') src = new Float32Array(buf.slice(off, off + 4 * n));
  else if (descr === '<f8') src = new Float64Array(buf.slice(off, off + 8 * n));
  else throw new Error('Unsupported dtype ' + descr + ' (use float32 or float64)');
  const z = new Float32Array(n);
  let mn = Infinity; for (let i = 0; i < n; i++) if (src[i] < mn) mn = src[i];
  for (let i = 0; i < n; i++) z[i] = src[i] - mn;
  return { rows: shape[0], cols: shape[1], step, z };
}

// Bilinear sample of the source at scaled coordinates (x, y) in mm. Outside the source the
// edge value is repeated.
function sampler(hf, scale) {
  const { rows, cols, step, z } = hf, inv = 1 / (step * scale);
  return (x, y) => {
    let fr = x * inv, fc = y * inv;
    if (fr < 0) fr = 0; else if (fr > rows - 1) fr = rows - 1;
    if (fc < 0) fc = 0; else if (fc > cols - 1) fc = cols - 1;
    let r0 = Math.floor(fr), c0 = Math.floor(fc);
    if (r0 > rows - 2) r0 = rows - 2; if (c0 > cols - 2) c0 = cols - 2;
    const tr = fr - r0, tc = fc - c0, i = r0 * cols + c0;
    return (z[i] * (1 - tc) + z[i + 1] * tc) * (1 - tr) + (z[i + cols] * (1 - tc) + z[i + cols + 1] * tc) * tr;
  };
}

export function sourceSize(hf, scale) {
  return { length: (hf.rows - 1) * hf.step * scale, width: (hf.cols - 1) * hf.step * scale };
}

// Sample every tile of the cut. Returns raw source heights (scaled by `scale`, not yet by the
// height multiplier) plus the global minimum used as the shared datum.
export function sampleCut(hf, p) {
  const s = sampler(hf, p.scale);
  const tl = p.L / p.nx, tw = p.W / p.ny;
  const n1 = Math.max(2, Math.round(tl / p.step)) + 1, n2 = Math.max(2, Math.round(tw / p.step)) + 1;
  const du = tl / (n1 - 1), dv = tw / (n2 - 1);
  const ct = Math.cos(p.theta), st = Math.sin(p.theta);
  const src = sourceSize(hf, p.scale);
  const tiles = [];
  let zmin = Infinity, zmax = -Infinity, outside = false;
  for (let j = 0; j < p.ny; j++) for (let i = 0; i < p.nx; i++) {
    const h = new Float32Array(n1 * n2);
    for (let b = 0; b < n2; b++) {
      const v = -p.W / 2 + j * tw + b * dv;
      for (let a = 0; a < n1; a++) {
        const u = -p.L / 2 + i * tl + a * du;
        const x = p.cx + u * ct - v * st, y = p.cy + u * st + v * ct;
        if (x < -1e-6 || y < -1e-6 || x > src.length + 1e-6 || y > src.width + 1e-6) outside = true;
        const val = s(x, y) * p.scale;
        h[b * n1 + a] = val;
        if (val < zmin) zmin = val; if (val > zmax) zmax = val;
      }
    }
    tiles.push({ i, j, index: j * p.nx + i + 1, n1, n2, du, dv, tl, tw, h });
  }
  return { tiles, zmin, zmax, outside, n1, n2, du, dv, tl, tw };
}

// Roughness of the cut after applying the height multiplier.
export function cutStats(cut, heightMul) {
  let n = 0, sum = 0, sum2 = 0, g2 = 0, sl = 0, mx = 0, steep = 0, ng = 0;
  for (const t of cut.tiles) {
    const { n1, n2, du, dv, h } = t;
    for (let k = 0; k < h.length; k++) { const z = h[k] * heightMul; sum += z; sum2 += z * z; n++; }
    for (let b = 0; b < n2 - 1; b++) for (let a = 0; a < n1 - 1; a++) {
      const k = b * n1 + a;
      const gx = ((h[k + 1] - h[k] + h[k + n1 + 1] - h[k + n1]) / (2 * du)) * heightMul;
      const gy = ((h[k + n1] - h[k] + h[k + n1 + 1] - h[k + 1]) / (2 * dv)) * heightMul;
      const q = gx * gx + gy * gy, ang = Math.atan(Math.sqrt(q));
      g2 += q; sl += ang; ng++; if (ang > mx) mx = ang; if (ang > Math.PI / 4) steep++;
    }
  }
  const mean = sum / n, deg = 180 / Math.PI;
  return {
    pv: (cut.zmax - cut.zmin) * heightMul,
    sq: Math.sqrt(Math.max(0, sum2 / n - mean * mean)),
    rmsSlope: Math.atan(Math.sqrt(g2 / ng)) * deg,
    meanSlope: (sl / ng) * deg,
    maxSlope: mx * deg,
    steepFrac: steep / ng,
  };
}

// Build one printable tile as an indexed, closed triangle mesh (mm, z up, origin at a corner).
//   opt.heightMul   vertical multiplier applied to the relief
//   opt.base        thickness under the lowest point of the whole cut (shared datum)
//   opt.mode        'solid' (flat base) | 'shell' (open back: thin skin + rim)
//   opt.skin, opt.rim   shell skin thickness and rim width
//   opt.mask        optional Uint8Array(n1*n2): 1 where the back label is engraved
//   opt.labelDepth  engraving depth
export function buildTile(t, cut, opt) {
  const { n1, n2, du, dv, h } = t, N = n1 * n2;
  const V = new Float32Array(N * 2 * 3);
  const top = new Float32Array(N), bot = new Float32Array(N);
  for (let k = 0; k < N; k++) top[k] = opt.base + (h[k] - cut.zmin) * opt.heightMul;
  if (opt.mode === 'shell') {
    const ra = Math.max(1, Math.round(opt.rim / du)), rb = Math.max(1, Math.round(opt.rim / dv));
    for (let b = 0; b < n2; b++) for (let a = 0; a < n1; a++) {
      const k = b * n1 + a;
      const inRim = a < ra || b < rb || a > n1 - 1 - ra || b > n2 - 1 - rb;
      bot[k] = inRim ? 0 : Math.max(0, top[k] - opt.skin);
    }
  }
  if (opt.mask && opt.labelDepth > 0) {
    for (let k = 0; k < N; k++) if (opt.mask[k] && top[k] - bot[k] - opt.labelDepth >= 0.8) bot[k] += opt.labelDepth;
  }
  for (let b = 0; b < n2; b++) for (let a = 0; a < n1; a++) {
    const k = b * n1 + a, x = a * du, y = b * dv;
    V[3 * k] = x; V[3 * k + 1] = y; V[3 * k + 2] = top[k];
    V[3 * (k + N)] = x; V[3 * (k + N) + 1] = y; V[3 * (k + N) + 2] = bot[k];
  }
  const cells = (n1 - 1) * (n2 - 1), per = 2 * (n1 - 1) + 2 * (n2 - 1);
  const F = new Uint32Array((cells * 4 + per * 2) * 3);
  let f = 0;
  for (let b = 0; b < n2 - 1; b++) for (let a = 0; a < n1 - 1; a++) {
    const k = b * n1 + a, k1 = k + 1, k2 = k + n1 + 1, k3 = k + n1;
    F[f++] = k; F[f++] = k1; F[f++] = k2; F[f++] = k; F[f++] = k2; F[f++] = k3;          // top, +z
    F[f++] = k + N; F[f++] = k2 + N; F[f++] = k1 + N; F[f++] = k + N; F[f++] = k3 + N; F[f++] = k2 + N; // bottom, -z
  }
  const loop = [];
  for (let a = 0; a < n1 - 1; a++) loop.push(a);
  for (let b = 0; b < n2 - 1; b++) loop.push(b * n1 + n1 - 1);
  for (let a = n1 - 1; a > 0; a--) loop.push((n2 - 1) * n1 + a);
  for (let b = n2 - 1; b > 0; b--) loop.push(b * n1);
  for (let q = 0; q < loop.length; q++) {
    const p0 = loop[q], p1 = loop[(q + 1) % loop.length];
    F[f++] = p0 + N; F[f++] = p1 + N; F[f++] = p1; F[f++] = p0 + N; F[f++] = p1; F[f++] = p0;
  }
  return { V, F, size: [t.tl, t.tw], zmax: Math.max(...topMax(top)) };
}
function topMax(top) { let m = -Infinity; for (let k = 0; k < top.length; k++) if (top[k] > m) m = top[k]; return [m]; }

export function meshVolume(m) {
  const { V, F } = m; let vol = 0;
  for (let i = 0; i < F.length; i += 3) {
    const a = 3 * F[i], b = 3 * F[i + 1], c = 3 * F[i + 2];
    vol += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) - V[a + 1] * (V[b] * V[c + 2] - V[b + 2] * V[c]) + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]);
  }
  return vol / 6;
}

// Every directed edge must appear once and be matched by its reverse.
export function isWatertight(m) {
  const { F } = m, nv = m.V.length / 3, seen = new Map();
  for (let i = 0; i < F.length; i += 3) for (let e = 0; e < 3; e++) {
    const a = F[i + e], b = F[i + (e + 1) % 3], key = a * nv + b;
    if (seen.has(key)) return false; seen.set(key, 1);
  }
  for (const key of seen.keys()) { const a = Math.floor(key / nv), b = key % nv; if (!seen.has(b * nv + a)) return false; }
  return true;
}

export function toBinarySTL(m, name = 'terrain tile') {
  const { V, F } = m, nt = F.length / 3;
  const buf = new ArrayBuffer(84 + 50 * nt), dv = new DataView(buf), u8 = new Uint8Array(buf);
  for (let i = 0; i < Math.min(80, name.length); i++) u8[i] = name.charCodeAt(i) & 0x7f;
  dv.setUint32(80, nt, true);
  let o = 84;
  for (let i = 0; i < F.length; i += 3) {
    const a = 3 * F[i], b = 3 * F[i + 1], c = 3 * F[i + 2];
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
    const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    dv.setFloat32(o, nx, true); dv.setFloat32(o + 4, ny, true); dv.setFloat32(o + 8, nz, true); o += 12;
    for (const k of [a, b, c]) { dv.setFloat32(o, V[k], true); dv.setFloat32(o + 4, V[k + 1], true); dv.setFloat32(o + 8, V[k + 2], true); o += 12; }
    o += 2;
  }
  return u8;
}

// Store-only ZIP writer. files: [{name, data: Uint8Array}]
let CRC;
function crc32(u8) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function makeZip(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), n = f.data.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, n, true); lh.setUint32(22, n, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true); ch.setUint32(20, n, true); ch.setUint32(24, n, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(new Uint8Array(ch.buffer), name);
    off += 30 + name.length + n;
  }
  let csize = 0; for (const c of central) csize += c.length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, csize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
