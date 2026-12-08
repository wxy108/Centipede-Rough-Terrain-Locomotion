# Experiment protocol (short)

Goal: film adult centipedes running along a backlit runway with flat, mild or rough terrain, and
measure body and leg waves from the silhouette. A mild electrical stimulus can be given through
the runway walls to trigger fast running.

## Setup

- **Runway**: 800 × 100 mm terrain (three printed tiles, see [TERRAIN.md](TERRAIN.md)) between
  two walls. Petroleum jelly on the walls keeps the animal from climbing out.
- **Backlight**: 24 V LED strips with a diffuser under the runway, on an aluminium-extrusion
  frame. The animal is imaged as a dark silhouette.
- **Camera**: Basler a2A5320-34g5m (monochrome, 5GigE) with an 8 mm lens (Edmund Optics #86-569), mounted overhead.
- **Stimulus**: horizontal copper strips on the inside of both walls, alternating between two
  poles. A bench DC supply feeds them through a 400 kΩ series resistor and a relay. An Arduino
  UNO R4 WiFi closes the relay for one timed pulse per button press (1 s by default, at least
  0.5 s between pulses) and logs each on/off time. A second button switches the backlight.
  In our bench tests the animal did not react at 30 V, started moving at 50 V and ran in bursts
  at 160 V (supply voltage, before the series resistor). These are observations, not a
  validated stimulation setting. Keep the stimulus loop floating and current-limited, and wear
  insulating gloves when the supply is on.

## Recording

- Region of interest 4800 × 700 px over the runway, 60 frames/s, 8-bit mono, about 0.17 mm/px.
  The scale is taken from a known length in the image (the 266 mm middle tile).
- Exposure and gain depend on the tile material because it changes the backlight:
  PETG 100 µs / 11 dB, PLA 150 µs / 15 dB.
- Recording is motion-triggered: a clip starts when a body-sized dark blob moves faster than
  3 mm/s, keeps 2 s before and 3 s after the motion, and is capped at 120 s.
- Clips are written to a local SSD and then moved to an archive disk.

## One session

1. Install the terrain for this condition; switch on the backlight; choose the material preset.
2. Check focus, exposure and that the whole runway is inside the region of interest.
3. Place one animal on the runway and let it move freely. Record spontaneous runs.
4. For stimulated runs, press the stimulus button once while the animal is on the runway.
5. Log animal ID, time, duration and terrain for each trial.
6. Repeat for each animal and each terrain condition.

## Analysis

1. Segment the silhouette in each frame and extract the body midline.
2. Measure the angle of each leg relative to the body along the midline.
3. Fit a travelling sinusoid to leg angle versus position along the body; its spatial frequency
   gives the number of leg waves on the body.
4. Use forward-moving bouts only. Speed is expressed in body lengths per second, and "burst"
   running is defined relative to each animal's own top speed.
