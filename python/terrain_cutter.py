#!/usr/bin/env python3
"""Terrain Cutter (Python): cut a height field into printable STL tiles.

Same maths as the browser app (app/index.html). Needs numpy; matplotlib only for --gui.

Examples
  # the lab runway: 800 x 100 mm, three tiles, rough (H = 1), solid flat base
  python terrain_cutter.py --out tiles

  # place the cut with the mouse, then press "Export STL"
  python terrain_cutter.py --gui --length 300 --width 100 --tiles 3 1

  # a random terrain, rotated cut, 4 x 2 open-back tiles
  python terrain_cutter.py --source random --seed 7 --sq 4 --center 300 150 \
      --length 320 --width 120 --angle 30 --tiles 4 2 --mode shell --out tiles

  # roughness gradient: flat at one end, H = 1.25 at the other, lab tile lengths
  python terrain_cutter.py --hmul 0 --hmul-end 1.25 --tile-lengths 267 266 267 --out gradient

  # regenerate tiles from a terrain_parameters.json written by either version
  python terrain_cutter.py --params terrain_parameters.json --out tiles

Units are millimetres. A height field is a 2-D array z[row, col]: rows along the length (X),
columns along the width (Y).
"""
import argparse
import json
import os
import struct
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
LAB_NPY = os.path.join(HERE, '..', 'data', 'libo8_reference_800x100mm_0p5mm.npy')
LAB_STEP = 0.5


# ----------------------------------------------------------------------------- sources
def _mulberry32(seed):
    a = seed & 0xFFFFFFFF
    m = 0xFFFFFFFF

    def imul(x, y):
        return (x * y) & m

    def rnd():
        nonlocal a
        a = (a + 0x6D2B79F5) & m
        t = imul(a ^ (a >> 15), 1 | a)
        t = ((t + imul(t ^ (t >> 7), 61 | t)) & m) ^ t
        return ((t ^ (t >> 14)) & m) / 4294967296.0
    return rnd


def random_field(length=600, width=300, step=0.5, lmin=10, lmax=80, alpha=1.5, sq=4, seed=1, waves=160):
    """Sum of plane waves with wavelengths lmin..lmax, amplitude ~ wavelength**alpha,
    normalised to RMS height `sq`. Same seed gives the same terrain as the browser app."""
    rows, cols = int(round(length / step)) + 1, int(round(width / step)) + 1
    r = np.arange(rows)[:, None] * step
    c = np.arange(cols)[None, :] * step
    z = np.zeros((rows, cols))
    rnd = _mulberry32(int(seed))
    for _ in range(waves):
        lam = lmin * (lmax / lmin) ** rnd()
        d, ph = rnd() * 2 * np.pi, rnd() * 2 * np.pi
        k = 2 * np.pi / lam
        z += lam ** alpha * np.cos(k * np.cos(d) * r + k * np.sin(d) * c + ph)
    z -= z.mean()
    z *= sq / np.sqrt((z ** 2).mean())
    return z - z.min(), step


def load_source(a):
    """Returns (z, step_mm, record) for the chosen source."""
    if a.source == 'lab':
        return np.load(LAB_NPY).astype(float), LAB_STEP, {'type': 'lab'}
    if a.source == 'random':
        kw = dict(length=a.field[0], width=a.field[1], lmin=a.lmin, lmax=a.lmax, alpha=a.alpha, sq=a.sq, seed=a.seed, step=0.5)
        z, step = random_field(**kw)
        return z, step, {'type': 'random', **kw}
    z = np.load(a.source).astype(float)
    if z.ndim != 2:
        sys.exit('height map must be a 2-D array (rows = length, cols = width)')
    return z - z.min(), a.source_step, {'type': 'file:' + os.path.basename(a.source), 'step': a.source_step}


# ----------------------------------------------------------------------------- cutting
def _bilinear(z, fr, fc):
    rows, cols = z.shape
    fr, fc = np.clip(fr, 0, rows - 1), np.clip(fc, 0, cols - 1)      # outside: repeat the edge
    r0 = np.minimum(np.floor(fr).astype(int), rows - 2)
    c0 = np.minimum(np.floor(fc).astype(int), cols - 2)
    tr, tc = fr - r0, fc - c0
    return ((z[r0, c0] * (1 - tc) + z[r0, c0 + 1] * tc) * (1 - tr)
            + (z[r0 + 1, c0] * (1 - tc) + z[r0 + 1, c0 + 1] * tc) * tr)


def sample_cut(z, src_step, scale, cx, cy, L, W, theta, nx, ny, step, tile_lengths=None):
    """Sample every tile of the cut. theta in radians. Heights are scaled by `scale` but not yet
    by the height multiplier. All tiles share the returned zmin as their datum."""
    lens = list(tile_lengths) if tile_lengths else [L / nx] * nx    # tile lengths along the cut
    starts = np.concatenate([[0], np.cumsum(lens)])
    tw = W / ny
    n2 = max(2, round(tw / step)) + 1
    dv = tw / (n2 - 1)
    ct, st = np.cos(theta), np.sin(theta)
    src_len, src_wid = (z.shape[0] - 1) * src_step * scale, (z.shape[1] - 1) * src_step * scale
    tiles, outside = [], False
    for j in range(ny):
        for i in range(nx):
            tl = lens[i]
            n1 = max(2, round(tl / step)) + 1
            du = tl / (n1 - 1)
            u = (-L / 2 + starts[i] + np.arange(n1) * du)[None, :]
            v = (-W / 2 + j * tw + np.arange(n2) * dv)[:, None]
            x, y = cx + u * ct - v * st, cy + u * st + v * ct
            outside |= bool((x < -1e-6).any() or (y < -1e-6).any() or (x > src_len + 1e-6).any() or (y > src_wid + 1e-6).any())
            h = _bilinear(z, x / (src_step * scale), y / (src_step * scale)) * scale   # h[b, a]
            tiles.append(dict(i=i, j=j, index=j * nx + i + 1, h=h, du=du, dv=dv, tl=tl, tw=tw, u0=float(starts[i])))
    zmin = min(t['h'].min() for t in tiles)
    zmax = max(t['h'].max() for t in tiles)
    return dict(tiles=tiles, zmin=zmin, zmax=zmax, outside=outside)


def apply_gradient(cut, h_start, h_end, L, ramp='linear'):
    """Roughness gradient along the length of the cut: the height multiplier goes from h_start
    at the start of the cut to h_end at its end. The relief is scaled about the mean height of
    the cut, so the surface stays level on average while it gets rougher. After this the tiles
    hold final relief; use a height multiplier of 1 downstream."""
    n = sum(t['h'].size for t in cut['tiles'])
    ref = sum(t['h'].sum() for t in cut['tiles']) / n
    for t in cut['tiles']:
        s = np.clip((t['u0'] + np.arange(t['h'].shape[1]) * t['du']) / L, 0, 1)
        if ramp == 'smooth':
            s = s * s * (3 - 2 * s)
        t['h'] = (h_start + (h_end - h_start) * s)[None, :] * (t['h'] - ref)
    cut['zmin'] = min(t['h'].min() for t in cut['tiles'])
    cut['zmax'] = max(t['h'].max() for t in cut['tiles'])
    return cut


def cut_stats(cut, hmul):
    """Roughness of the cut after the height multiplier."""
    hs = np.concatenate([t['h'].ravel() for t in cut['tiles']]) * hmul
    g2, ang = [], []
    for t in cut['tiles']:
        h = t['h'] * hmul
        gx = (h[:-1, 1:] - h[:-1, :-1] + h[1:, 1:] - h[1:, :-1]) / (2 * t['du'])
        gy = (h[1:, :-1] - h[:-1, :-1] + h[1:, 1:] - h[:-1, 1:]) / (2 * t['dv'])
        q = gx ** 2 + gy ** 2
        g2.append(q.ravel()); ang.append(np.arctan(np.sqrt(q)).ravel())
    g2, ang = np.concatenate(g2), np.concatenate(ang)
    return dict(pv=float((cut['zmax'] - cut['zmin']) * hmul), sq=float(hs.std()),
                rmsSlope=float(np.degrees(np.arctan(np.sqrt(g2.mean())))), meanSlope=float(np.degrees(ang.mean())),
                maxSlope=float(np.degrees(ang.max())), steepFrac=float((ang > np.pi / 4).mean()))


# ----------------------------------------------------------------------------- back label
_SEG = {  # seven-segment digits: a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle
    '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg'}
_SEG_LINES = {'a': (0, 1, 1, 1), 'b': (1, 1, 1, .5), 'c': (1, .5, 1, 0), 'd': (0, 0, 1, 0), 'e': (0, .5, 0, 0), 'f': (0, 1, 0, .5), 'g': (0, .5, 1, .5)}


def _stroke(X, Y, x0, y0, x1, y1, hw):
    dx, dy = x1 - x0, y1 - y0
    t = np.clip(((X - x0) * dx + (Y - y0) * dy) / (dx * dx + dy * dy), 0, 1)
    return np.hypot(X - x0 - t * dx, Y - y0 - t * dy) <= hw


def label_mask(t):
    """Boolean mask[b, a] of the tile number and a direction arrow, laid out as read from the
    back of the tile (so it is mirrored in x). The arrow points to +X of the tile."""
    n2, n1 = t['h'].shape
    hmm = min(22.0, 0.4 * t['tw'], 0.4 * t['tl'])
    hw = max(0.9, hmm * 0.07)                      # stroke half-width
    dh, dw, gap = hmm * 0.62, hmm * 0.34, hmm * 0.2
    text = str(t['index'])
    total = len(text) * dw + (len(text) - 1) * gap
    # back-view coordinates: X' to the right, Y' up, origin at the tile centre
    Xv = (np.arange(n1) * t['du'] - t['tl'] / 2)[None, :]
    Yv = (np.arange(n2) * t['dv'] - t['tw'] / 2)[:, None]
    view = np.zeros((n2, n1), bool)
    y0 = hmm * 0.02
    for k, ch in enumerate(text):
        x0 = -total / 2 + k * (dw + gap)
        for s in _SEG[ch]:
            a = _SEG_LINES[s]
            view |= _stroke(Xv, Yv, x0 + a[0] * dw, y0 + a[1] * dh, x0 + a[2] * dw, y0 + a[3] * dh, hw)
    ay, al = -hmm * 0.3, hmm * 0.9                 # arrow, pointing left in the back view (= +X of the tile)
    view |= _stroke(Xv, Yv, al / 2, ay, -al / 2, ay, hw)
    view |= _stroke(Xv, Yv, -al / 2, ay, -al / 2 + hmm * 0.2, ay + hmm * 0.14, hw)
    view |= _stroke(Xv, Yv, -al / 2, ay, -al / 2 + hmm * 0.2, ay - hmm * 0.14, hw)
    return view[:, ::-1]                           # back view -> tile x


# ----------------------------------------------------------------------------- mesh + STL
def build_tile(t, cut, hmul=1.0, base=2.0, mode='solid', skin=2.0, rim=2.0, label_depth=0.6):
    """Closed triangle mesh of one tile: (V [n, 3], F [m, 3]). z up, origin at a corner.
    mode 'solid' = flat base; 'shell' = open back (skin + rim)."""
    h = t['h']
    n2, n1 = h.shape
    N = n1 * n2
    top = base + (h - cut['zmin']) * hmul
    bot = np.zeros_like(top)
    if mode == 'shell':
        ra, rb = max(1, round(rim / t['du'])), max(1, round(rim / t['dv']))
        bot = np.maximum(0, top - skin)
        bot[:rb, :] = 0; bot[-rb:, :] = 0; bot[:, :ra] = 0; bot[:, -ra:] = 0
    if label_depth > 0:
        m = label_mask(t) & (top - bot - label_depth >= 0.8)
        bot = bot + m * label_depth
    x = np.tile(np.arange(n1) * t['du'], n2)
    y = np.repeat(np.arange(n2) * t['dv'], n1)
    V = np.concatenate([np.column_stack([x, y, top.ravel()]), np.column_stack([x, y, bot.ravel()])])
    k = (np.arange(n2 - 1)[:, None] * n1 + np.arange(n1 - 1)[None, :]).ravel()
    k1, k2, k3 = k + 1, k + n1 + 1, k + n1
    top_f = np.concatenate([np.column_stack([k, k1, k2]), np.column_stack([k, k2, k3])])
    bot_f = np.concatenate([np.column_stack([k, k2, k1]), np.column_stack([k, k3, k2])]) + N
    loop = np.concatenate([np.arange(n1 - 1), np.arange(n2 - 1) * n1 + n1 - 1,
                           (n2 - 1) * n1 + np.arange(n1 - 1, 0, -1), np.arange(n2 - 1, 0, -1) * n1])
    p0, p1 = loop, np.roll(loop, -1)
    wall = np.concatenate([np.column_stack([p0 + N, p1 + N, p1]), np.column_stack([p0 + N, p1, p0])])
    return V, np.concatenate([top_f, bot_f, wall])


def is_watertight(F):
    e = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    n = int(F.max()) + 1
    key = e[:, 0].astype(np.int64) * n + e[:, 1]
    rev = e[:, 1].astype(np.int64) * n + e[:, 0]
    return len(np.unique(key)) == len(key) and np.array_equal(np.sort(key), np.sort(rev))


def mesh_volume(V, F):
    return float(np.einsum('ij,ij->i', V[F[:, 0]], np.cross(V[F[:, 1]], V[F[:, 2]])).sum() / 6)


def write_stl(path, V, F, name='terrain tile'):
    tri = V[F].astype('<f4')
    nrm = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1), 1e-30)[:, None]
    rec = np.zeros(len(F), dtype=[('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])
    rec['n'], rec['v'] = nrm, tri
    with open(path, 'wb') as f:
        f.write(name.encode('ascii', 'replace')[:80].ljust(80, b'\0') + struct.pack('<I', len(F)) + rec.tobytes())


# ----------------------------------------------------------------------------- export
def export(z, src_step, src_rec, a, quiet=False):
    cut = sample_cut(z, src_step, a.scale, a.center[0], a.center[1], a.length, a.width, np.radians(a.angle), a.tiles[0], a.tiles[1], a.step, a.tile_lengths)
    grad = a.hmul_end is not None
    hmul = 1.0 if grad else a.hmul
    if grad:
        apply_gradient(cut, a.hmul, a.hmul_end, a.length, a.ramp)
    stats = cut_stats(cut, hmul)
    os.makedirs(a.out, exist_ok=True)
    depth = 0.0 if a.no_label else a.label_depth
    n, names = len(cut['tiles']), []
    for t in cut['tiles']:
        V, F = build_tile(t, cut, hmul, a.base, a.mode, a.skin, a.rim, depth)
        if not is_watertight(F):
            sys.exit('tile %d is not a closed mesh' % t['index'])
        htag = ('%g' % a.hmul).replace('.', 'p') + (('to' + ('%g' % a.hmul_end).replace('.', 'p')) if grad else '')
        name = '%s_T%0*d_H%s_%.0fx%.0fmm_%s.stl' % (a.prefix, max(2, len(str(n))), t['index'], htag, t['tl'], t['tw'], a.mode)
        write_stl(os.path.join(a.out, name), V, F, name)
        names.append(name)
        if not quiet:
            print('%s  %d triangles, %.1f cm3, height %.1f mm' % (name, len(F), mesh_volume(V, F) / 1000, V[:, 2].max()))
    rec = {'tool': 'centipede-rough-terrain / terrain cutter (python)', 'source': src_rec,
           'uniform_scale': a.scale, 'height_multiplier': a.hmul,
           'height_multiplier_end': a.hmul_end, 'ramp': a.ramp if grad else None, 'tile_lengths_mm': a.tile_lengths,
           'cut': {'centre_mm': list(a.center), 'length_mm': a.length, 'width_mm': a.width, 'rotation_deg': a.angle, 'tiles': list(a.tiles), 'grid_step_mm': a.step},
           'body': {'mode': a.mode, 'base_mm': a.base, 'skin_mm': a.skin, 'rim_mm': a.rim, 'back_label_depth_mm': depth},
           'roughness': stats}
    with open(os.path.join(a.out, 'terrain_parameters.json'), 'w') as f:
        json.dump(rec, f, indent=2)
    if not quiet:
        print('p-v %.1f mm, Sq %.2f mm, RMS slope %.1f deg, max slope %.0f deg, %.1f %% steeper than 45 deg'
              % (stats['pv'], stats['sq'], stats['rmsSlope'], stats['maxSlope'], 100 * stats['steepFrac']))
        if cut['outside']:
            print('WARNING: the cut reaches past the edge of the source; heights there repeat the edge value.')
        print('%d tiles written to %s' % (n, os.path.abspath(a.out)))
    return names, stats


# ----------------------------------------------------------------------------- mouse GUI
class CutGui:
    """Top view of the terrain with a draggable cut. Drag inside = move, blue dot = rotate
    (wheel also rotates, Shift = 5 deg steps), corner squares = resize."""

    def __init__(self, z, src_step, src_rec, a):
        import matplotlib.pyplot as plt
        from matplotlib.widgets import Button
        self.z, self.src_step, self.src_rec, self.a, self.plt = z, src_step, src_rec, a, plt
        self.drag = None
        self.fig, self.ax = plt.subplots(figsize=(12, 6))
        self.fig.subplots_adjust(bottom=0.14)
        ext = [0, (z.shape[0] - 1) * src_step * a.scale, 0, (z.shape[1] - 1) * src_step * a.scale]
        self.ax.imshow(z.T * a.scale * a.hmul, origin='lower', extent=ext, cmap='gist_earth', aspect='equal')
        pad = 0.25 * max(ext[1], ext[3])           # room to reach handles that hang over the edge
        self.ax.set_xlim(-pad, ext[1] + pad); self.ax.set_ylim(-pad, ext[3] + pad)
        self.ax.set_xlabel('X (mm)'); self.ax.set_ylabel('Y (mm)')
        self.lines, = self.ax.plot([], [], color='#d9480f', lw=1.5)
        self.corners, = self.ax.plot([], [], 's', color='#d9480f', ms=8)
        self.rot, = self.ax.plot([], [], 'o', color='#1c7ed6', ms=10)
        self.btn = Button(self.fig.add_axes([0.80, 0.02, 0.16, 0.06]), 'Export STL')
        self.btn.on_clicked(self.on_export)
        c = self.fig.canvas
        c.mpl_connect('button_press_event', self.on_press)
        c.mpl_connect('motion_notify_event', self.on_move)
        c.mpl_connect('button_release_event', lambda e: setattr(self, 'drag', None))
        c.mpl_connect('scroll_event', self.on_scroll)
        self.redraw()

    def _frame(self):
        a = self.a
        th = np.radians(a.angle)
        R = np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]])
        return np.array(a.center, float), R, max(12, 0.25 * min(a.length, a.width))

    def redraw(self):
        a = self.a
        c, R, arm = self._frame()
        L, W, nx, ny = a.length, a.width, a.tiles[0], a.tiles[1]
        segs = [[(-L / 2, -W / 2), (L / 2, -W / 2), (L / 2, W / 2), (-L / 2, W / 2), (-L / 2, -W / 2)], [(L / 2, 0), (L / 2 + arm, 0)]]
        segs += [[(-L / 2 + i * L / nx, -W / 2), (-L / 2 + i * L / nx, W / 2)] for i in range(1, nx)]
        segs += [[(-L / 2, -W / 2 + j * W / ny), (L / 2, -W / 2 + j * W / ny)] for j in range(1, ny)]
        xs, ys = [], []
        for s in segs:
            p = np.array(s) @ R.T + c
            xs += list(p[:, 0]) + [np.nan]; ys += list(p[:, 1]) + [np.nan]
        self.lines.set_data(xs, ys)
        self.cpts = np.array([(L / 2, W / 2), (L / 2, -W / 2), (-L / 2, W / 2), (-L / 2, -W / 2)]) @ R.T + c
        self.corners.set_data(self.cpts[:, 0], self.cpts[:, 1])
        self.rpt = np.array([L / 2 + arm, 0]) @ R.T + c
        self.rot.set_data([self.rpt[0]], [self.rpt[1]])
        cut = sample_cut(self.z, self.src_step, a.scale, c[0], c[1], L, W, np.radians(a.angle), nx, ny, max(1.0, a.step))
        s = cut_stats(cut, a.hmul)
        self.ax.set_title('%d tiles of %.1f x %.1f mm | centre (%.1f, %.1f), %.1f deg | p-v %.1f mm, Sq %.2f mm, RMS slope %.1f deg%s'
                          % (nx * ny, L / nx, W / ny, c[0], c[1], a.angle, s['pv'], s['sq'], s['rmsSlope'], '  | CUT OUTSIDE SOURCE' if cut['outside'] else ''), fontsize=10)
        self.fig.canvas.draw_idle()

    def _near(self, e, pt):
        px = self.ax.transData.transform(pt)
        return np.hypot(px[0] - e.x, px[1] - e.y) < 12

    def on_press(self, e):
        if e.inaxes is not self.ax or e.button != 1:
            return
        c, R, _ = self._frame()
        if self._near(e, self.rpt):
            self.drag = ('rotate',)
        elif any(self._near(e, p) for p in self.cpts):
            self.drag = ('resize',)
        else:
            loc = (np.array([e.xdata, e.ydata]) - c) @ R
            if abs(loc[0]) <= self.a.length / 2 and abs(loc[1]) <= self.a.width / 2:
                self.drag = ('move', e.xdata, e.ydata, c.copy())

    def on_move(self, e):
        if not self.drag or e.inaxes is not self.ax:
            return
        a = self.a
        c, R, _ = self._frame()
        p = np.array([e.xdata, e.ydata])
        if self.drag[0] == 'move':
            a.center = list(self.drag[3] + p - np.array(self.drag[1:3]))
        elif self.drag[0] == 'rotate':
            ang = np.degrees(np.arctan2(p[1] - c[1], p[0] - c[0]))
            a.angle = float(round(ang / 5) * 5 if e.key == 'shift' else ang)
        else:
            loc = (p - c) @ R
            a.length, a.width = max(5.0, round(2 * abs(loc[0]))), max(5.0, round(2 * abs(loc[1])))
        self.redraw()

    def on_scroll(self, e):
        self.a.angle += (5 if e.key == 'shift' else 1) * (1 if e.button == 'up' else -1)
        self.redraw()

    def on_export(self, _):
        export(self.z, self.src_step, self.src_rec, self.a)

    def show(self):
        self.plt.show()


# ----------------------------------------------------------------------------- command line
def parse(argv=None):
    p = argparse.ArgumentParser(description='Cut a height field into printable STL tiles.', formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__.split('Examples')[1])
    g = p.add_argument_group('terrain source')
    g.add_argument('--source', default='lab', help="'lab' (reference terrain), 'random', or the path of a 2-D .npy height map in mm")
    g.add_argument('--source-step', type=float, default=0.5, help='sample spacing of a .npy height map (mm)')
    g.add_argument('--field', type=float, nargs=2, default=[600, 300], metavar=('LEN', 'WID'), help='random: field size (mm)')
    g.add_argument('--lmin', type=float, default=10, help='random: shortest wavelength (mm)')
    g.add_argument('--lmax', type=float, default=80, help='random: longest wavelength (mm)')
    g.add_argument('--alpha', type=float, default=1.5, help='random: large-feature weight')
    g.add_argument('--sq', type=float, default=4, help='random: RMS height (mm)')
    g.add_argument('--seed', type=int, default=1)
    g = p.add_argument_group('size and roughness')
    g.add_argument('--scale', type=float, default=1.0, help='uniform scale of X, Y and Z')
    g.add_argument('--hmul', type=float, default=1.0, help='height multiplier (0 flat, 0.5 mild, 1 rough)')
    g.add_argument('--hmul-end', type=float, default=None, help='roughness gradient: multiplier at the far end of the cut (--hmul is the near end)')
    g.add_argument('--ramp', choices=['linear', 'smooth'], default='linear', help='gradient profile along the length (smooth = zero slope at both ends)')
    g = p.add_argument_group('cut')
    g.add_argument('--center', type=float, nargs=2, metavar=('X', 'Y'), help='default: centre of the source')
    g.add_argument('--length', type=float, help='default: whole source')
    g.add_argument('--width', type=float, help='default: whole source')
    g.add_argument('--angle', type=float, default=0.0, help='rotation (deg)')
    g.add_argument('--tiles', type=int, nargs=2, default=[3, 1], metavar=('NX', 'NY'), help='tiles along length and width')
    g.add_argument('--tile-lengths', type=float, nargs='+', metavar='MM', help='unequal tile lengths along the cut, e.g. 267 266 267 (must add up to --length)')
    g.add_argument('--step', type=float, default=0.6, help='mesh grid step (mm)')
    g = p.add_argument_group('printable body')
    g.add_argument('--mode', choices=['solid', 'shell'], default='solid', help='solid flat base, or open-back shell')
    g.add_argument('--base', type=float, default=2.0, help='thickness under the lowest point (mm)')
    g.add_argument('--skin', type=float, default=2.0, help='shell skin thickness (mm)')
    g.add_argument('--rim', type=float, default=2.0, help='shell rim width (mm)')
    g.add_argument('--label-depth', type=float, default=0.6, help='depth of the number engraved on the back (mm)')
    g.add_argument('--no-label', action='store_true')
    p.add_argument('--params', help='read every setting from a terrain_parameters.json')
    p.add_argument('--out', default='tiles', help='output folder')
    p.add_argument('--prefix', default='Terrain')
    p.add_argument('--gui', action='store_true', help='place the cut with the mouse')
    a = p.parse_args(argv)
    if a.params:
        r = json.load(open(a.params))
        s, c, b = r['source'], r['cut'], r['body']
        if s['type'] == 'random':
            a.source, a.field, a.lmin, a.lmax, a.alpha, a.sq, a.seed = 'random', [s['length'], s['width']], s['lmin'], s['lmax'], s['alpha'], s['sq'], s['seed']
        elif s['type'] == 'lab':
            a.source = 'lab'
        elif a.source in ('lab', 'random'):
            sys.exit("these parameters use the height map '%s'; pass it with --source" % s['type'][5:])
        a.scale, a.hmul = r['uniform_scale'], r['height_multiplier']
        a.hmul_end, a.tile_lengths = r.get('height_multiplier_end'), r.get('tile_lengths_mm')
        a.ramp = r.get('ramp') or 'linear'
        a.center, a.length, a.width, a.angle, a.tiles, a.step = c['centre_mm'], c['length_mm'], c['width_mm'], c['rotation_deg'], c['tiles'], c['grid_step_mm']
        a.mode, a.base, a.skin, a.rim, a.label_depth = b['mode'], b['base_mm'], b['skin_mm'], b['rim_mm'], b['back_label_depth_mm']
        a.no_label = a.label_depth <= 0
    return a


def main(argv=None):
    a = parse(argv)
    z, src_step, src_rec = load_source(a)
    src_len, src_wid = (z.shape[0] - 1) * src_step * a.scale, (z.shape[1] - 1) * src_step * a.scale
    a.center = list(a.center) if a.center else [src_len / 2, src_wid / 2]
    a.length = a.length or src_len
    a.width = a.width or src_wid
    if a.tile_lengths:
        if abs(sum(a.tile_lengths) - a.length) > 1e-6:
            sys.exit('--tile-lengths add up to %g mm but the cut is %g mm long' % (sum(a.tile_lengths), a.length))
        a.tiles = [len(a.tile_lengths), a.tiles[1]]
    if a.gui:
        CutGui(z, src_step, src_rec, a).show()
    else:
        export(z, src_step, src_rec, a)


if __name__ == '__main__':
    main()
