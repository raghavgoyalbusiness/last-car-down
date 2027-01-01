# Credits

Every asset in this project that was not made for it, with its source and licence.
All corridor and cab geometry, signage, masks, displays, decals, the CCTV picture and baked lighting were made for this project, as were
all synthesised sounds (motor, tube, cables, bell, doors, room tones, breathing, creatures, stings) and every spoken line's words.

## Shipped in the build

### Characters and motion: Microsoft Rocketbox Avatar Library
Copyright (c) 2020 Microsoft Corporation. **MIT License**.
Source: https://github.com/microsoft/Microsoft-Rocketbox (licence text: `LICENSE.md` in that repository, reproduced below)

| Asset | Used for |
|---|---|
| `Male_Adult_03`, `Male_Adult_07`, `Male_Adult_12`, `Male_Adult_14`, `Male_Adult_20`, `Female_Adult_01`, `Female_Adult_04`, `Female_Adult_09`, `Medical_Female_01` (facial rigs and textures) | People, mimics and creatures |
| `m_walk_neutral_01`, `m_walk_slow_01`, `m_walk_bruised`, `f_walk_injured`, `f_walk_neutral_01`, `m_run_fast_01`, `f_run_fast_01`, `m_run_injured`, `f_run_injured`, `m_walk_drunk`, `f_walk_drunk`, `m_idle_nervous_01`, `m_idle_breathe_01` | Walks, runs, staggers and idles |
| `m_idle_look_around_01`, `f_idle_look_around_01`, `m_knock_door`, `m_gestic_talk_nervous_01`, `f_gestic_talk_femalestressed_01`, `m_gestic_listen_sad_01`, `f_gestic_listen_sad_01` | Passengers looking back, knocking, pleading, waiting |

Changes made: converted from FBX to GLB, one level of subdivision, separate eye material, facial shapes combined into ten morph targets, textures repacked to WebP, then colour and normal maps compressed to KTX2 (Basis Universal ETC1S) and geometry compressed with meshopt.

### Scanned surfaces: Poly Haven (CC0 1.0)
Source: `https://polyhaven.com/a/<name>`. Licence: https://polyhaven.com/license

| Asset | Used for |
|---|---|
| `peeling_painted_wall` | Paint layer on walls and ceiling |
| `rough_plaster_broken` | Bare plaster under the paint |
| `worn_tile_floor` | Bed under the lost floor tiles |
| `linoleum_brown` | Linoleum tiles |
| `rubber_tiles` | Cab floor |
| `green_metal_rust` | Flat doors |

### Scanned props: Poly Haven (CC0 1.0)
`trashbag`, `cardboard_box_01`, `plastic_monobloc_chair_01`, `power_box_01`, `WetFloorSign_01`, `bleach_bottle`, `plastic_bottle_gallon`, `plastic_crate_01`, `wicker_basket_01`, `rubber_boots`, `korean_fire_extinguisher_01`, `metal_jerrycan`, `painted_wooden_chair_01`

Used across the four corridors (residential, laundry, flooded, burned). Changes made: decimated, re-textured at lower resolution, charred or wetted by shader in the burned and flooded corridors.

### Scanned surfaces: ambientCG (CC0 1.0)
Source: `https://ambientcg.com/a/<name>`. Licence: https://docs.ambientcg.com/license/

| Asset | Used for |
|---|---|
| `Metal054A` | Brushed steel of the cab |

### Sound recordings: Kenney (CC0 1.0)
Created and distributed by Kenney, https://kenney.nl. Licence: https://creativecommons.org/publicdomain/zero/1.0/

| Pack | Files | Used for |
|---|---|---|
| Impact Sounds | `footstep_concrete_000`–`004`, `footstep_carpet_000`–`004`, `footstep_snow_000`–`004`, `footstep_grass_000`–`004` | Footsteps on linoleum, the cab's rubber and burned ash |
| Impact Sounds | `impactMetal_heavy_000`–`003`, `impactMetal_light_002`, `impactPlate_heavy_000`, `_002`, `_004`, `impactWood_heavy_003` | Door slams, pounding on the doors, the breaker, the floor counter, a distant impact |
| Interface Sounds | `switch_003`, `click_002` | Door relay, the CLOSE button |
| RPG Audio | `metalClick`, `metalLatch` | The CLOSE button, the floor counter |
| Sci-fi Sounds | `lowFrequency_explosion_000`, `_001` | Distant impacts |

Changes made: mixed with synthesised layers, pitched, filtered, trimmed, re-encoded to mono MP3.

### Voices: Kokoro-82M text-to-speech (Apache 2.0)
Model by hexgrad, https://huggingface.co/hexgrad/Kokoro-82M, licence Apache 2.0. Run through `kokoro-onnx` (MIT), https://github.com/thewh1teagle/kokoro-onnx,
with its v1.0 int8 model and voice files. All lines were written for this game. Voices used: `am_michael`, `am_onyx`, `am_adam`, `am_eric`, `bm_george`,
`af_sarah`, `af_bella`, `bf_emma`, `af_jessica`, and `af_nicole` for the whisper (resynthesised as breath through the voice's own filter).

## Libraries
Shipped: three.js (MIT), including from its add-ons the meshopt decoder (meshoptimizer, MIT, Arseny Kapoulkine) and the Basis Universal
transcoder in `public/basis/` (Apache 2.0, Binomial LLC); postprocessing (Zlib), N8AO (CC0 1.0), Howler (MIT).

Build tools only, not shipped: Vite (MIT), Vitest (MIT), TypeScript (Apache 2.0), Blender `bpy` (GPL), NumPy and SciPy (BSD), Pillow (MIT-CMU),
soundfile (BSD), kokoro-onnx (MIT), imageio-ffmpeg (BSD) with its FFmpeg build (LGPL/GPL), playwright-core (Apache 2.0),
gltfpack and meshoptimizer (MIT), glTF-Transform (MIT), and ktx2-encoder (MIT) with the Basis Universal encoder it wraps (Apache 2.0).

## Rocketbox licence text

MIT License

Copyright (c) 2020 Microsoft

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
