"""Rebuild data/libo8_reference_800x100mm_0p5mm.npy from the three printed H1 runway STLs.

The lab's printed "rough" runway is three open-back tiles (267 + 266 + 267 mm long, 100 mm wide).
This script takes the upward-facing faces of each tile, resamples them on a 0.5 mm grid, joins
the tiles along the length and subtracts the minimum, so the result is the terrain relief in mm
at the printed (adult) scale. Rows run along the 800 mm length, columns across the 100 mm width.

usage: python extract_reference_from_stl.py R01.stl R02.stl R03.stl out.npy
"""
import struct, sys
import numpy as np
from matplotlib.tri import Triangulation, LinearTriInterpolator

STEP = 0.5

def load_binary_stl(path):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[80:84])[0]
    assert len(b) == 84 + 50 * n, 'not a binary STL'
    rec = np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])
    return np.frombuffer(b, dtype=rec, count=n, offset=84)['v'].astype(np.float64)

def top_surface(path):
    tri = load_binary_stl(path)
    V, inv = np.unique(tri.reshape(-1, 3).round(6), axis=0, return_inverse=True)
    F = inv.reshape(-1, 3)
    nrm = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1), 1e-30)[:, None]
    top = F[nrm[:, 2] > 0.05]                      # upward-facing faces = terrain surface
    return LinearTriInterpolator(Triangulation(V[:, 0], V[:, 1], top), V[:, 2]), V[:, 0].max(), V[:, 1].max()

def main(paths, out):
    blocks, y0 = [], 0.0
    total = None
    surfaces = [top_surface(p) for p in paths]
    total = sum(s[2] for s in surfaces)
    for interp, width, length in surfaces:
        gx = np.arange(0, width + 1e-9, STEP)
        last = y0 + length >= total - 1e-6
        gy = np.arange(y0, y0 + length + (1e-9 if last else -1e-9), STEP) - y0
        X, Y = np.meshgrid(np.clip(gx, 1e-6, width - 1e-6), np.clip(gy, 1e-6, length - 1e-6))
        blocks.append(np.asarray(interp(X, Y).filled(np.nan)))
        y0 += length
    Z = np.vstack(blocks)
    assert not np.isnan(Z).any()
    H = (Z - Z.min()).astype(np.float32)
    np.save(out, H)
    print(out, H.shape, 'p-v %.2f mm, Sq %.2f mm' % (H.max(), H.std()))

if __name__ == '__main__':
    main(sys.argv[1:-1], sys.argv[-1])
