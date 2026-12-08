# Centipede rough-terrain runway

Materials to reproduce the rough-terrain runway used for adult centipede locomotion experiments
in the LIBR lab (Penn State): how the terrain was designed and printed, a short experiment
protocol, and a browser app that cuts any terrain into printable STL tiles.

| | |
|---|---|
| [`app/index.html`](app/index.html) | **Terrain Cutter.** Download this one file and open it in a browser. No install, works offline. |
| [`docs/TERRAIN.md`](docs/TERRAIN.md) | Where the terrain comes from, how it was scaled, modelled and printed, and what we changed along the way. |
| [`docs/PROTOCOL.md`](docs/PROTOCOL.md) | Short experiment protocol: setup, stimulus, recording, tracking. |
| [`data/`](data) | The reference terrain as a height array (`.npy`, mm, 0.5 mm grid, 800 × 100 mm). |

## Terrain Cutter

![Placing a rotated cut on a terrain](docs/app_cut.png)

1. **Choose a terrain**: the lab reference terrain, a random band-limited terrain (wavelength range,
   RMS height, seed), or your own height map (`.npy` or grayscale image).
2. **Set size and roughness**: a uniform scale (to match your animal's body length) and a height
   multiplier (0 = flat, 0.5 = our "mild", 1 = our "rough").
3. **Place the cut with the mouse**: drag inside the orange frame to move it, drag the blue ball to
   rotate it (Shift snaps to 5°; Shift + wheel also rotates), drag a corner to resize. Drag anywhere
   else to orbit the view. Every value can also be typed.
4. **Choose the number of tiles** along the length and the width. Any count works; all tiles share
   one height datum, so neighbouring tiles meet without a step.
5. **Choose the body**: solid with a flat base (prints flat on the bed), or an open-back thin
   shell (less material, more translucent). Optionally engrave the tile number and a direction
   arrow on the back.
6. **Export**: one ZIP with every tile as a binary STL (mm) plus `terrain_parameters.json`, which
   records all settings so the same tiles can be regenerated.

The side panel reports peak-to-valley height, RMS height, slope statistics and the fraction of
the surface steeper than 45° for the current cut, so you can match a target roughness before
printing. "Tile preview" shows the exact solids that will be exported.

![Exported tiles seen from below](docs/app_tiles.png)

To reproduce our runway: press **Lab runway preset** (800 × 100 mm, three tiles) and export.

### Building from source

```
npm install
npm test          # mesh builder checks (closed meshes, seam continuity, reference roughness)
npm run build     # writes app/index.html
```

`src/core.js` holds the terrain maths (sampling, tiling, meshing, STL and ZIP writers) with no
browser dependency; `src/main.js` is the interface (three.js).
