import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { REF_META, REF_B64 } from './reference.js';
import * as C from './core.js';

const $ = id => document.getElementById(id);
const num = id => parseFloat($(id).value);
const deg = Math.PI / 180;

// ---------------------------------------------------------------- state
const S = {
  hf: null, sourceName: 'lab', cut: null,
  p: { scale: 1, cx: 400, cy: 50, L: 800, W: 100, theta: 0, nx: 3, ny: 1, step: 0.6 },
  view: 'source',
};

// ---------------------------------------------------------------- three.js scene
const wrap = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
wrap.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf3f4f6);
const camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);
camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = false;
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(-0.6, -1, 1.4); scene.add(sun);

const sourceGroup = new THREE.Group(), cutGroup = new THREE.Group(), tileGroup = new THREE.Group();
scene.add(sourceGroup, cutGroup, tileGroup);
let needRender = true;
const render = () => { needRender = true; };
controls.addEventListener('change', render);
(function loop() { requestAnimationFrame(loop); if (needRender) { needRender = false; renderer.render(scene, camera); } })();
function resize() {
  const w = wrap.clientWidth, h = wrap.clientHeight;
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); render();
}
new ResizeObserver(resize).observe(wrap);

function ramp(t) { // height colour: slate -> teal -> sand
  const stops = [[0.20, 0.25, 0.36], [0.16, 0.52, 0.56], [0.55, 0.74, 0.55], [0.93, 0.87, 0.66], [0.98, 0.97, 0.93]];
  const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1), i = Math.floor(x), f = x - i;
  return stops[i].map((a, k) => a + (stops[i + 1][k] - a) * f);
}
function disposeGroup(g) { for (const o of [...g.children]) { g.remove(o); o.geometry?.dispose(); o.material?.dispose(); } }

function frameCamera(cx, cy, size) {
  controls.target.set(cx, cy, 0);
  camera.position.set(cx - size * 0.25, cy - size * 0.95, size * 0.75);
  camera.near = size / 500; camera.far = size * 20; camera.updateProjectionMatrix(); controls.update(); render();
}

// ---------------------------------------------------------------- source terrain display
function heightMul() { return num('hmul'); }
function rebuildSource(reframe) {
  disposeGroup(sourceGroup);
  const hf = S.hf, sc = S.p.scale, hm = heightMul();
  const dec = Math.max(1, Math.ceil(Math.sqrt((hf.rows * hf.cols) / 350000)));
  const nr = Math.floor((hf.rows - 1) / dec) + 1, nc = Math.floor((hf.cols - 1) / dec) + 1;
  const pos = new Float32Array(nr * nc * 3), col = new Float32Array(nr * nc * 3);
  let mx = 0; for (let i = 0; i < hf.z.length; i++) if (hf.z[i] > mx) mx = hf.z[i];
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const k = r * nc + c, z = hf.z[r * dec * hf.cols + c * dec];
    pos[3 * k] = r * dec * hf.step * sc; pos[3 * k + 1] = c * dec * hf.step * sc; pos[3 * k + 2] = z * sc * hm;
    const rgb = ramp(z / (mx || 1)); col[3 * k] = rgb[0]; col[3 * k + 1] = rgb[1]; col[3 * k + 2] = rgb[2];
  }
  const idx = new Uint32Array((nr - 1) * (nc - 1) * 6); let f = 0;
  for (let r = 0; r < nr - 1; r++) for (let c = 0; c < nc - 1; c++) {
    const k = r * nc + c; idx[f++] = k; idx[f++] = k + nc; idx[f++] = k + nc + 1; idx[f++] = k; idx[f++] = k + nc + 1; idx[f++] = k + 1;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
  sourceGroup.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })));
  S.zTop = mx * sc * hm;
  const sz = C.sourceSize(hf, sc);
  $('srcinfo').textContent = `Source: ${sz.length.toFixed(0)} × ${sz.width.toFixed(0)} mm at this scale, ${hf.rows} × ${hf.cols} samples`;
  if (reframe) frameCamera(sz.length / 2, sz.width / 2, Math.max(sz.length, sz.width * 2));
  render();
}

// ---------------------------------------------------------------- cut overlay (drag to move / rotate / resize)
const overlayMat = new THREE.LineBasicMaterial({ color: 0xd9480f, depthTest: false });
const fillMat = new THREE.MeshBasicMaterial({ color: 0xd9480f, transparent: true, opacity: 0.10, depthTest: false, side: THREE.DoubleSide });
const handleMat = new THREE.MeshBasicMaterial({ color: 0xd9480f, depthTest: false });
const rotMat = new THREE.MeshBasicMaterial({ color: 0x1c7ed6, depthTest: false });
let fillMesh, handles = [];
function rebuildOverlay() {
  disposeGroup(cutGroup); handles = [];
  const { L, W, nx, ny, cx, cy, theta } = S.p, z = (S.zTop || 0) + 1;
  const pts = [];
  const seg = (x0, y0, x1, y1) => pts.push(x0, y0, 0, x1, y1, 0);
  seg(-L / 2, -W / 2, L / 2, -W / 2); seg(L / 2, -W / 2, L / 2, W / 2); seg(L / 2, W / 2, -L / 2, W / 2); seg(-L / 2, W / 2, -L / 2, -W / 2);
  for (let i = 1; i < nx; i++) seg(-L / 2 + (i * L) / nx, -W / 2, -L / 2 + (i * L) / nx, W / 2);
  for (let j = 1; j < ny; j++) seg(-L / 2, -W / 2 + (j * W) / ny, L / 2, -W / 2 + (j * W) / ny);
  const hs = Math.max(L, W) * 0.012 + 1.2, arm = Math.max(12, Math.min(L, W) * 0.25);
  seg(L / 2, 0, L / 2 + arm, 0);
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const lines = new THREE.LineSegments(lg, overlayMat); lines.renderOrder = 10; cutGroup.add(lines);
  fillMesh = new THREE.Mesh(new THREE.PlaneGeometry(L, W), fillMat); fillMesh.renderOrder = 9; cutGroup.add(fillMesh);
  for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const h = new THREE.Mesh(new THREE.BoxGeometry(hs * 1.6, hs * 1.6, hs * 0.6), handleMat.clone());
    h.position.set((sx * L) / 2, (sy * W) / 2, 0); h.userData.kind = 'resize'; h.renderOrder = 11; cutGroup.add(h); handles.push(h);
  }
  const r = new THREE.Mesh(new THREE.SphereGeometry(hs * 1.1, 20, 12), rotMat.clone());
  r.position.set(L / 2 + arm, 0, 0); r.userData.kind = 'rotate'; r.renderOrder = 11; cutGroup.add(r); handles.push(r);
  cutGroup.position.set(cx, cy, z); cutGroup.rotation.z = theta;
  cutGroup.visible = S.view === 'source';
  render();
}

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let drag = null;
function pick(ev) {
  const b = renderer.domElement.getBoundingClientRect();
  ndc.set(((ev.clientX - b.left) / b.width) * 2 - 1, -((ev.clientY - b.top) / b.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function planePoint() {
  const z = cutGroup.position.z, o = ray.ray.origin, d = ray.ray.direction;
  if (Math.abs(d.z) < 1e-6) return null;
  const t = (z - o.z) / d.z; return t > 0 ? { x: o.x + d.x * t, y: o.y + d.y * t } : null;
}
renderer.domElement.addEventListener('pointerdown', ev => {
  if (S.view !== 'source' || ev.button !== 0) return;
  pick(ev);
  const hh = ray.intersectObjects(handles, false)[0];
  const kind = hh ? hh.object.userData.kind : ray.intersectObject(fillMesh, false)[0] ? 'move' : null;
  if (!kind) return;
  const pt = planePoint(); if (!pt) return;
  drag = { kind, p0: pt, c0: { x: S.p.cx, y: S.p.cy } };
  controls.enabled = false; renderer.domElement.setPointerCapture(ev.pointerId); ev.preventDefault();
}, true);
renderer.domElement.addEventListener('pointermove', ev => {
  if (!drag) {
    if (S.view !== 'source') return;
    pick(ev);
    const hh = ray.intersectObjects(handles, false)[0];
    renderer.domElement.style.cursor = hh ? (hh.object.userData.kind === 'rotate' ? 'alias' : 'nwse-resize') : ray.intersectObject(fillMesh, false)[0] ? 'move' : 'grab';
    return;
  }
  pick(ev); const pt = planePoint(); if (!pt) return;
  const p = S.p;
  if (drag.kind === 'move') { p.cx = drag.c0.x + pt.x - drag.p0.x; p.cy = drag.c0.y + pt.y - drag.p0.y; }
  else if (drag.kind === 'rotate') {
    let a = Math.atan2(pt.y - p.cy, pt.x - p.cx);
    if (ev.shiftKey) a = Math.round(a / (5 * deg)) * 5 * deg;
    p.theta = a;
  } else {
    const dx = pt.x - p.cx, dy = pt.y - p.cy, c = Math.cos(-p.theta), s = Math.sin(-p.theta);
    p.L = Math.max(5, Math.round(2 * Math.abs(dx * c - dy * s))); p.W = Math.max(5, Math.round(2 * Math.abs(dx * s + dy * c)));
  }
  writeInputs(); updateCut();
});
const endDrag = ev => { if (drag) { drag = null; controls.enabled = true; try { renderer.domElement.releasePointerCapture(ev.pointerId); } catch (e) { /* not captured */ } } };
renderer.domElement.addEventListener('pointerup', endDrag);
renderer.domElement.addEventListener('pointercancel', endDrag);
renderer.domElement.addEventListener('wheel', ev => { // Shift + wheel rotates the cut
  if (!ev.shiftKey || S.view !== 'source') return;
  ev.preventDefault(); ev.stopImmediatePropagation();
  S.p.theta += (ev.deltaY > 0 ? 1 : -1) * deg * (ev.altKey ? 0.2 : 1); writeInputs(); updateCut();
}, { capture: true, passive: false });

// ---------------------------------------------------------------- inputs <-> state
const fields = { scale: 'scale', cx: 'cx', cy: 'cy', L: 'len', W: 'wid', nx: 'nx', ny: 'ny', step: 'step' };
function writeInputs() {
  const p = S.p;
  for (const k in fields) $(fields[k]).value = +p[k].toFixed(k === 'scale' ? 4 : 2);
  let a = (p.theta / deg) % 360; if (a > 180) a -= 360; if (a < -180) a += 360;
  $('ang').value = +a.toFixed(1);
}
function readInputs() {
  const p = S.p;
  for (const k in fields) { const v = num(fields[k]); if (isFinite(v)) p[k] = v; }
  p.nx = Math.max(1, Math.round(p.nx)); p.ny = Math.max(1, Math.round(p.ny));
  p.L = Math.max(5, p.L); p.W = Math.max(5, p.W); p.step = Math.min(5, Math.max(0.2, p.step)); p.scale = Math.max(0.05, p.scale);
  const a = num('ang'); if (isFinite(a)) p.theta = a * deg;
}
function buildOptions() {
  return { heightMul: heightMul(), base: Math.max(0.4, num('base')), mode: $('mode').value, skin: Math.max(0.4, num('skin')), rim: Math.max(0.4, num('rim')), labelDepth: $('label').checked ? Math.max(0, num('ldepth')) : 0 };
}

let pending = false;
function updateCut() {
  rebuildOverlay();
  if (pending) return; pending = true;
  requestAnimationFrame(() => {
    pending = false;
    S.cut = C.sampleCut(S.hf, { ...S.p, step: Math.max(S.p.step, 0.5) });
    const st = C.cutStats(S.cut, heightMul()), t = S.cut;
    const o = buildOptions(), nt = S.p.nx * S.p.ny;
    const n1 = Math.max(2, Math.round(t.tl / S.p.step)) + 1, n2 = Math.max(2, Math.round(t.tw / S.p.step)) + 1;
    const tris = (n1 - 1) * (n2 - 1) * 4 + 4 * (n1 + n2 - 2);
    $('stats').innerHTML =
      row('Tiles', `${nt} × ${t.tl.toFixed(1)} × ${t.tw.toFixed(1)} mm`) +
      row('Tile height', `${(o.base + st.pv).toFixed(1)} mm max`) +
      row('Peak-to-valley', `${st.pv.toFixed(1)} mm`) + row('RMS height Sq', `${st.sq.toFixed(2)} mm`) +
      row('RMS slope', `${st.rmsSlope.toFixed(1)}°`) + row('Mean slope', `${st.meanSlope.toFixed(1)}°`) +
      row('Max slope', `${st.maxSlope.toFixed(0)}°`) + row('Area steeper than 45°', `${(st.steepFrac * 100).toFixed(1)} %`) +
      row('STL size', `${((84 + 50 * tris) / 1e6).toFixed(1)} MB per tile`);
    $('warn').textContent = t.outside ? 'The cut reaches past the edge of the source. Heights there repeat the edge value — move, shrink or rotate the cut.' : '';
    S.stats = st;
    if (S.view === 'tiles') rebuildTiles();
  });
}
const row = (a, b) => `<div class="r"><span>${a}</span><b>${b}</b></div>`;

// ---------------------------------------------------------------- back labels
function labelMask(t) {
  const { n1, n2, du, dv } = t;
  const cv = document.createElement('canvas'); cv.width = n1; cv.height = n2;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const hmm = Math.min(22, 0.4 * t.tw, 0.4 * t.tl), hpx = hmm / dv;
  g.fillStyle = '#000'; g.fillRect(0, 0, n1, n2); g.fillStyle = '#fff'; g.strokeStyle = '#fff';
  g.save(); g.scale(dv / du, 1); // keep glyphs undistorted when du != dv
  const cxp = (n1 / 2) * (du / dv), cyp = n2 / 2;
  g.font = `bold ${hpx}px Arial, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(t.index), cxp, cyp - hpx * 0.18);
  // arrow: points to +X of the tile (to the left when the tile is seen from the back)
  const ay = cyp + hpx * 0.62, al = hpx * 0.9, aw = Math.max(1.6, hpx * 0.11);
  g.lineWidth = aw; g.beginPath(); g.moveTo(cxp + al / 2, ay); g.lineTo(cxp - al / 2 + aw, ay); g.stroke();
  g.beginPath(); g.moveTo(cxp - al / 2 - aw, ay); g.lineTo(cxp - al / 2 + aw * 2.2, ay - aw * 1.8); g.lineTo(cxp - al / 2 + aw * 2.2, ay + aw * 1.8); g.closePath(); g.fill();
  g.restore();
  const d = g.getImageData(0, 0, n1, n2).data, mask = new Uint8Array(n1 * n2);
  // canvas (px, py) is the view from the back: x mirrored, y up
  for (let py = 0; py < n2; py++) for (let px = 0; px < n1; px++) if (d[4 * (py * n1 + px)] > 127) mask[(n2 - 1 - py) * n1 + (n1 - 1 - px)] = 1;
  return mask;
}
function buildAll(step) {
  const cut = C.sampleCut(S.hf, { ...S.p, step });
  const o = buildOptions();
  return cut.tiles.map(t => ({ t, mesh: C.buildTile(t, cut, { ...o, mask: o.labelDepth > 0 ? labelMask(t) : null }) }));
}

// ---------------------------------------------------------------- tile preview
function rebuildTiles() {
  disposeGroup(tileGroup);
  const p = S.p;
  const step = Math.max(p.step, Math.sqrt((p.L * p.W) / 450000));
  const gap = Math.max(4, Math.min(p.L, p.W) * 0.04);
  for (const { t, mesh } of buildAll(step)) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.V, 3)); g.setIndex(new THREE.BufferAttribute(mesh.F, 1));
    const flat = g.toNonIndexed(); flat.computeVertexNormals(); g.dispose();
    const m = new THREE.Mesh(flat, new THREE.MeshStandardMaterial({ color: 0xd8dde3, roughness: 0.85, flatShading: false }));
    m.position.set(t.i * (t.tl + gap), t.j * (t.tw + gap), 0); tileGroup.add(m);
  }
  S.tileExtent = { x: p.L + (p.nx - 1) * gap, y: p.W + (p.ny - 1) * gap };
  render();
}
function setView(v) {
  S.view = v;
  $('vsrc').classList.toggle('on', v === 'source'); $('vtiles').classList.toggle('on', v === 'tiles');
  sourceGroup.visible = v === 'source'; cutGroup.visible = v === 'source'; tileGroup.visible = v === 'tiles';
  $('hint').textContent = v === 'source'
    ? 'Drag inside the orange frame to move the cut · blue ball rotates (Shift = 5° steps) · corner squares resize · Shift + wheel rotates · drag elsewhere to orbit, right-drag to pan, wheel to zoom'
    : 'These are the solids that will be exported. Orbit underneath to check the back, rim and labels.';
  if (v === 'tiles') { rebuildTiles(); frameCamera(S.tileExtent.x / 2, S.tileExtent.y / 2, Math.max(S.tileExtent.x, S.tileExtent.y * 2)); }
  else { const sz = C.sourceSize(S.hf, S.p.scale); frameCamera(sz.length / 2, sz.width / 2, Math.max(sz.length, sz.width * 2)); }
}

// ---------------------------------------------------------------- sources
function setSource(hf, name, fit) {
  S.hf = hf; S.sourceName = name;
  if (fit) {
    const sz = C.sourceSize(hf, S.p.scale);
    Object.assign(S.p, { cx: sz.length / 2, cy: sz.width / 2, theta: 0 });
    S.p.L = Math.min(S.p.L, Math.floor(sz.length)); S.p.W = Math.min(S.p.W, Math.floor(sz.width));
  }
  writeInputs(); rebuildSource(true); updateCut();
}
const labHF = C.decodeReference(REF_META, REF_B64);
function randomParams() { return { length: num('rlen'), width: num('rwid'), lmin: num('lmin'), lmax: num('lmax'), alpha: num('alpha'), sq: num('rsq'), seed: Math.round(num('seed')), step: 0.5 }; }
function sourceChanged() {
  const v = $('source').value;
  for (const id of ['box-lab', 'box-random', 'box-file']) $(id).hidden = id !== 'box-' + v;
  if (v === 'lab') { S.p.scale = 1; setSource(labHF, 'lab', true); }
  if (v === 'random') { S.p.scale = 1; setSource(C.randomField(randomParams()), 'random', true); }
}
async function loadFile(file) {
  try {
    let hf;
    if (/\.npy$/i.test(file.name)) hf = C.parseNpy(await file.arrayBuffer(), num('fstep'));
    else {
      const bmp = await createImageBitmap(file);
      const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
      const g = cv.getContext('2d'); g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, bmp.width, bmp.height).data, hmax = num('fhmax');
      const rows = bmp.width, cols = bmp.height, z = new Float32Array(rows * cols); // image x -> length, image y (down) -> width
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const i = 4 * ((cols - 1 - c) * rows + r); z[r * cols + c] = ((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255) * hmax; }
      hf = { rows, cols, step: num('fstep'), z };
    }
    S.p.scale = 1; setSource(hf, 'file:' + file.name, true); $('ferr').textContent = '';
  } catch (e) { $('ferr').textContent = e.message; }
}

// ---------------------------------------------------------------- export
function paramsRecord() {
  const o = buildOptions(), p = S.p;
  return {
    tool: 'centipede-rough-terrain / terrain cutter', exported: new Date().toISOString(),
    source: S.sourceName === 'random' ? { type: 'random', ...randomParams() } : { type: S.sourceName },
    uniform_scale: p.scale, height_multiplier: o.heightMul,
    cut: { centre_mm: [p.cx, p.cy], length_mm: p.L, width_mm: p.W, rotation_deg: p.theta / deg, tiles: [p.nx, p.ny], grid_step_mm: p.step },
    body: { mode: o.mode, base_mm: o.base, skin_mm: o.skin, rim_mm: o.rim, back_label_depth_mm: o.labelDepth },
    roughness: S.stats,
  };
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
function tileName(t, total) {
  const pad = String(t.index).padStart(String(total).length < 2 ? 2 : String(total).length, '0');
  return `${$('prefix').value.trim() || 'Terrain'}_T${pad}_H${String(heightMul()).replace('.', 'p')}_${t.tl.toFixed(0)}x${t.tw.toFixed(0)}mm_${$('mode').value}.stl`;
}
async function exportAll(asZip) {
  readInputs();
  const btns = [$('expzip'), $('expsep')]; btns.forEach(b => (b.disabled = true));
  $('expmsg').textContent = 'Building…'; await new Promise(r => setTimeout(r, 30));
  try {
    const built = buildAll(S.p.step), files = [];
    for (const { t, mesh } of built) {
      if (!C.isWatertight(mesh)) throw new Error('Tile ' + t.index + ' is not a closed mesh');
      files.push({ name: tileName(t, built.length), data: C.toBinarySTL(mesh, tileName(t, built.length)) });
    }
    const rec = new TextEncoder().encode(JSON.stringify(paramsRecord(), null, 2));
    if (asZip) { files.push({ name: 'terrain_parameters.json', data: rec }); download(C.makeZip(files), `${$('prefix').value.trim() || 'Terrain'}_${built.length}tiles.zip`); }
    else { for (const f of files) { download(new Blob([f.data], { type: 'model/stl' }), f.name); await new Promise(r => setTimeout(r, 350)); } download(new Blob([rec], { type: 'application/json' }), 'terrain_parameters.json'); }
    $('expmsg').textContent = `Exported ${built.length} closed STL tile${built.length > 1 ? 's' : ''}.`;
  } catch (e) { $('expmsg').textContent = 'Export failed: ' + e.message; }
  btns.forEach(b => (b.disabled = false));
}

// ---------------------------------------------------------------- wiring
for (const id of ['cx', 'cy', 'len', 'wid', 'ang', 'nx', 'ny', 'step']) $(id).addEventListener('input', () => { readInputs(); updateCut(); });
for (const id of ['base', 'skin', 'rim', 'ldepth', 'label', 'mode']) $(id).addEventListener('input', () => { $('shellopts').hidden = $('mode').value !== 'shell'; updateCut(); });
$('hmul').addEventListener('input', () => { $('hmulv').textContent = heightMul().toFixed(2); rebuildSource(false); updateCut(); });
$('scale').addEventListener('change', () => {
  const old = S.p.scale; readInputs(); const k = S.p.scale / old; S.p.cx *= k; S.p.cy *= k; writeInputs(); rebuildSource(true); updateCut();
});
$('source').addEventListener('change', sourceChanged);
$('regen').addEventListener('click', () => setSource(C.randomField(randomParams()), 'random', true));
$('newseed').addEventListener('click', () => { $('seed').value = Math.floor(Math.random() * 1e6); $('regen').click(); });
$('file').addEventListener('change', ev => ev.target.files[0] && loadFile(ev.target.files[0]));
$('vsrc').addEventListener('click', () => setView('source')); $('vtiles').addEventListener('click', () => setView('tiles'));
$('expzip').addEventListener('click', () => exportAll(true)); $('expsep').addEventListener('click', () => exportAll(false));
$('fitall').addEventListener('click', () => { const sz = C.sourceSize(S.hf, S.p.scale); Object.assign(S.p, { cx: sz.length / 2, cy: sz.width / 2, L: Math.floor(sz.length), W: Math.floor(sz.width), theta: 0 }); writeInputs(); updateCut(); });
$('preset').addEventListener('click', () => {
  $('source').value = 'lab'; $('hmul').value = 1; $('hmulv').textContent = '1.00'; $('mode').value = 'solid'; $('shellopts').hidden = true;
  Object.assign(S.p, { scale: 1, L: 800, W: 100, nx: 3, ny: 1 }); sourceChanged();
});

$('shellopts').hidden = true; $('hmulv').textContent = heightMul().toFixed(2);
resize(); sourceChanged(); setView('source');
window.__terrain = { S, C, buildAll, paramsRecord, setView, updateCut, writeInputs }; // for tests / console use
