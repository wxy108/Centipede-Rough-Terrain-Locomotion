// node tools/test_core.mjs  — checks the mesh builder against the lab reference numbers.
import { REF_META, REF_B64 } from '../src/reference.js';
import * as C from '../src/core.js';

const hf = C.decodeReference(REF_META, REF_B64);
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) process.exitCode = 1; };

const p = { scale: 1, cx: 400, cy: 50, L: 800, W: 100, theta: 0, nx: 3, ny: 1, step: 0.5 };
const cut = C.sampleCut(hf, p);
const s1 = C.cutStats(cut, 1), s15 = C.cutStats(cut, 1.5);
console.log('H1  ', s1); console.log('H1.5', s15);
ok(Math.abs(s1.pv - 22.27) < 0.05 && Math.abs(s1.sq - 4.03) < 0.02, 'H1 matches printed tiles (p-v 22.3 mm, Sq 4.03 mm)');
ok(Math.abs(s15.pv - 33.4) < 0.05 && Math.abs(s15.sq - 6.05) < 0.03, 'H1.5 matches printed tiles (p-v 33.4 mm, Sq 6.04 mm)');
ok(!cut.outside, 'full-runway cut lies inside the source');

for (const mode of ['solid', 'shell']) {
  const opt = { heightMul: 1, base: 2, mode, skin: 2, rim: 2, labelDepth: 0.6 };
  let prevEdge = null;
  for (const t of cut.tiles) {
    const mask = new Uint8Array(t.n1 * t.n2);
    for (let b = 60; b < 100; b++) for (let a = 40; a < 60; a++) mask[b * t.n1 + a] = 1;
    const m = C.buildTile(t, cut, { ...opt, mask });
    const vol = C.meshVolume(m);
    ok(C.isWatertight(m) && vol > 0, `${mode} tile ${t.index}: watertight, volume ${(vol / 1000).toFixed(1)} cm3, ${m.F.length / 3} triangles`);
    // seam continuity with previous tile along the length
    const N = t.n1 * t.n2, first = [], last = [];
    for (let b = 0; b < t.n2; b++) { first.push(m.V[3 * (b * t.n1) + 2]); last.push(m.V[3 * (b * t.n1 + t.n1 - 1) + 2]); }
    if (prevEdge) ok(Math.max(...first.map((z, k) => Math.abs(z - prevEdge[k]))) < 1e-4, `seam ${t.index - 1}|${t.index} heights match`);
    prevEdge = last;
    const stl = C.toBinarySTL(m);
    ok(stl.length === 84 + 50 * m.F.length / 3, `STL size ${(stl.length / 1e6).toFixed(1)} MB`);
  }
}

// rotated, rescaled cut into many tiles
const p2 = { scale: 0.8, cx: 300, cy: 40, L: 120, W: 60, theta: 0.5, nx: 4, ny: 3, step: 0.6 };
const cut2 = C.sampleCut(hf, p2);
ok(cut2.tiles.length === 12, '4 x 3 cut gives 12 tiles');
ok(cut2.tiles.every(t => C.isWatertight(C.buildTile(t, cut2, { heightMul: 2, base: 1.2, mode: 'shell', skin: 1.5, rim: 2 }))), 'all 12 rotated shell tiles watertight');

const rf = C.randomField({ length: 200, width: 100, lmin: 8, lmax: 60, sq: 4, seed: 7 });
const cr = C.sampleCut(rf, { scale: 1, cx: 100, cy: 50, L: 200, W: 100, theta: 0, nx: 1, ny: 1, step: 0.5 });
const sr = C.cutStats(cr, 1); console.log('random', sr);
ok(Math.abs(sr.sq - 4) < 0.05, 'random field hits target Sq');
const rf2 = C.randomField({ length: 200, width: 100, lmin: 8, lmax: 60, sq: 4, seed: 7 });
ok(rf.z.every((v, i) => v === rf2.z[i]), 'random field is reproducible from its seed');
