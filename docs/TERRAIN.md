# The terrain: origin, model and printing

## 1. Where the terrain comes from

The runway terrain is not an arbitrary bumpy surface. It is the same height field used as rough
ground in the lab's centipede locomotion simulation, so that animal and simulation walk on the
same shape.

- Source: the simulation height array "Libo 8 mm"
  (`libo_cutoff8_triangle_refined_0p5mm.npz`, 0.5 mm grid, in simulation units).
- **Not documented here:** how that array was generated inside the simulation project. The
  generator script lives with the simulation code and was not available when this repository
  was assembled. The authors should add it or describe it here.

## 2. Scaling to the animal

The simulated centipede is smaller than our adults, so the whole terrain is scaled uniformly
(X, Y and Z by the same factor) to keep the terrain-to-body proportions:

| | |
|---|---|
| Adult body length (mean of our animals) | 150.68 mm |
| Simulated trunk length | 111.35 mm |
| Uniform scale | **1.35** |

A strip of the scaled terrain is cut to the runway footprint, **800 × 100 mm**.

## 3. Roughness levels

Roughness is varied by multiplying only the height by a factor *H*; the horizontal pattern
stays the same, so bumps sit in the same places at every level.

| Level | *H* | Peak-to-valley | RMS height Sq | RMS slope | Max slope |
|---|---|---|---|---|---|
| Flat | 0 | 0 | 0 | 0° | 0° |
| Mild | 0.5 | 11.1 mm | 2.0 mm | 11° | 38° |
| Rough | 1 | 22.3 mm | 4.0 mm | 21° | 58° |
| Extra rough | 1.5 | 33.4 mm | 6.0 mm | 31° | 67° |

Values are measured on the printed geometry over the whole runway (0.5 mm sampling) and can be
reproduced in the Terrain Cutter. Before the 1.35 scaling the same *H* = 1 terrain has a
peak-to-valley of 16.5 mm, so quote the scale together with any height figure.

At *H* = 1.5 about 8 % of the surface is steeper than 45°, which matters both for the animal and
for printing without supports.

## 4. From height field to printable tiles

1. Cut the footprint from the scaled height field.
2. Split it into tiles that fit the printer. Ours: three tiles, 267 + 266 + 267 mm long, 100 mm
   wide. All tiles use one common height datum, so the surface is continuous across the seams.
3. Turn each tile into a closed solid. We used two bodies:
   - **Open back**: a 2 mm skin that follows the terrain, with a 2 mm rim around the edge and
     nothing underneath. Uses little material and passes more backlight.
   - **Solid, flat base**: terrain on top, flat underneath, at least 2 mm thick under the lowest
     point. Heavier, but it lies flat on the bed and prints without supports.
4. Engrave the tile number and a direction arrow 0.6 mm deep on the back so the printed tiles
   can be assembled in the right order and orientation.
5. Export binary STL in millimetres.

The Terrain Cutter does all five steps. `data/libo8_reference_800x100mm_0p5mm.npy` is the
800 × 100 mm reference at the printed scale (*H* = 1). It was recovered from the top surfaces of
our printed STL files with `tools/extract_reference_from_stl.py`, and reproduces their
peak-to-valley and RMS height.

## 5. Printing

- Printer: Bambu Lab H2D. The tile length was chosen to fit its bed.
- Material: PETG at first, PLA later. The runway is filmed against a backlight, so the tile's
  translucency changes the image: camera exposure and gain have to be set per material (see the
  protocol).
- Layer height 0.16 mm for the solid tiles; sparse gyroid infill (8 %) is enough.
- Check the slicer preview at every seam edge and at the steepest slopes before printing.

## 6. What we changed, and why

| Date (2026) | Version | Note |
|---|---|---|
| Nov 3 | Eight solid 220.5 mm square tiles (441 × 882 mm panel), numbered backs | First print of the terrain as a wide panel. |
| Nov 5–6 | 800 × 100 mm strip | Switched to a narrow runway so the animal stays in the camera's field. |
| Nov 13 | Mild (*H* = 0.5) and flat tiles, open back, printed upright | Added the lower roughness levels. |
| Nov 17 | Open back without the top ramp | Simplified geometry of the rough and mild sets. |
| Nov 30 | *H* = 1.5 set, numbers on the back | A rougher level. The diagonal supports in the open back were removed. |
| Dec 1 | *H* = 1.5 with solid flat base | The open-back *H* = 1.5 tiles could not be printed reliably; filling the underside fixed it. |
| Dec 7 | PLA | Change of print material; recording preset changed with it. |

Practical lessons: an open back saves material but becomes hard to print as the relief gets
taller; a solid flat base is the safe choice. Number the backs. Keep one height datum for the
whole set or the seams will show a step.
