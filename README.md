# LAST CAR DOWN

First-person browser horror. Vite, TypeScript, Three.js. Static, no backend.

Live: **https://last-car-down.vercel.app** (Vercel project `last-car-down`).

```bash
npm run dev      # http://localhost:5410
npm run build
npm test
```

## Status
All four stages are built. A run goes from floor 30 to the lobby and can end five ways, with every encounter type, all nine mimic tells, the CCTV monitor, four corridors, spatial sound with captions, menus, a share card and phone play.

Space, the in-world button or the thumb button closes the door. Esc (or the pause button on a phone) pauses, and so does leaving the tab or window. `?seed=123` picks the car; without it you get tonight's car, the same for everyone that day (UTC).

If something goes wrong the game says what happened and offers the one thing to do: no WebGL 2 (which browsers work), a download that failed (Try again), the graphics context lost mid-ride (Start again).

On a phone it asks to be held sideways and pauses when turned upright, goes full screen on Ride where the browser allows (Android; on an iPhone, add it to the home screen), and keeps pictures at 1024 px to stay within a phone's video memory. On a slow connection the car simply descends for longer until the next floor has arrived.

Settings, kept in this browser: volume, captions, reduced jump scares (the three loud scares become quiet ones), reduced flashing (failing lights dim instead of strobing), and picture quality. On Auto, quality starts high on a computer and at Medium on a phone, then steps down while frames run slow, and only while the doors are shut.

## Layout
| Folder | What it holds |
|---|---|
| `src/sim` | The rules. Seeded, no rendering, unit tested |
| `src/game` | Who appears, how the picture follows the rules, menus, settings, the result card, picture quality, input |
| `src/render` | Scene, materials, people, post effects, the CCTV feed, and the feeder that hands pictures to the GPU a slice per frame (`feeder.ts`) |
| `src/audio` | Sound engine (Howler + Web Audio HRTF) and the soundscape that follows the game |

## Checking it in a real browser (dev server running)
| Command | What it does |
|---|---|
| `node tools/dev/play.mjs careful 2 out/` | Plays a whole run fast and photographs each encounter. Also `idle`, `mash`, `leaveone`, `look` |
| `node tools/dev/live.mjs run` | Plays in real time and times every frame. Also `full` (cost with 12 aboard) and `phone`. `UNCAPPED=1` lifts vsync to see the real cost |
| `node tools/dev/sound.mjs 7 60 out/ [careful\|idle]` | Plays in real time, records the game's own mix to `mix.webm` and logs levels, events and captions |
| `node tools/dev/steps.mjs 7` | Footfalls per second and stride for every walker (what the footstep sounds follow) |
| `node tools/dev/menus.mjs out/ careful 7` | Screenshots the warning, title, settings, a ride, pause and the result, and saves the share card. `leaveone` or `idle` for other endings, `PHONE=1` for a phone, `FRAMES=1` for frames through the failure scene |
| `node tools/dev/compiles.mjs 11` | A whole run drawing every frame: lists every shader compiled after the title and every slow frame |
| `node tools/dev/prof.mjs 40 11` | Plays live under Chrome's CPU profiler and lists what the main thread did in each slow frame (`MIN=25` for the threshold) |
| `node tools/dev/load.mjs 5411` | Against `npm run preview`: megabytes until the title is up, and after. `RIDE=1` presses Ride too |
| `node tools/dev/page.mjs out.png "seed=7"` | The whole page (menus included) once loaded, with console errors. A third argument points it at another site; `WARN=1` keeps the content warning, `PHONE=1` for a phone |
| `node tools/dev/e2e.mjs 7 [site]` | A whole visit with real input only (clicks, keys, the in-world button, touch with `PHONE=1`): warning, settings and reload, a run in real time with a pause and a tab switch, the result, save, ride again. Frame times, slow frames, memory, errors. `NET=300` slows the connection to 300 KB/s after the title |
| `node tools/dev/faults.mjs` | Forces each failure for real (no WebGL 2, a failed download, a lost graphics context) and checks the screen and its button |
| `node tools/dev/soak.mjs 3 7` | Several runs in a row: JS heap and three's geometry, texture and program counts after each, to catch leaks |
| `node tools/dev/cost.mjs 7 4` | One busy frame's draw calls, triangles and JS time, then real-time frames; the second number slows the CPU that many times |
| `node tools/dev/firstuse.mjs 11` | A whole run: every shader program whose first use (three's error checks and uniform lookups, which wait on the GPU process) cost over 2 ms after the title. Should print nothing |
| `node tools/dev/upbench.mjs` | What texture uploads cost in this browser on a blank page, whole and in slices |
| `node tools/dev/feedcost.mjs` | Lists slow renders and the shader programs they compile, to hunt hitches |
| `node tools/dev/shot.mjs out.png "still&z=2.5&t=2"` | One frozen frame. Add `&who=Male_Adult_07`, `&creature`, `&warp=neck:.1`, `&yaw=35`, `&open=.5` |

`play.mjs` and `load.mjs` take `BASE=https://last-car-down.vercel.app` to run against the live site instead.

## Keeping frames steady
What made descents drop frames, and what now prevents it:
- **Pictures** reach the GPU through `src/render/feeder.ts`, at most 768 KB a frame, only while the doors are shut. Chrome passes texture data through a transfer buffer of a few megabytes, and a call that overflows it waits for the GPU process to finish whatever frame it is drawing.
- **Blend shapes** (the faces) live in a float texture read by the head's own shader (`Character.useMorphs`), sent the same way. three would otherwise build its own in one go on a person's first draw.
- **A new person's parts** are drawn behind the shut doors one per frame, only once their pictures are all on the GPU. Each person has one skeleton (a clone gives every part its own, each a bone texture three updates on every pass), freed when they leave.
- **Low tiers** redraw the floor and door reflections every other frame, and phones transcode textures on two threads, not four.
- **Shaders:** everything that can appear is built behind the loading screen, including the shadow pass's own depth programs (`world.warmShadows`), and each program's first use is run there too (`world.finishPrograms`). Stand-ins for a hood, hair and the laundry's steel stay alive for the whole session, because three deletes a program once nothing uses it. Corridor surfaces are all two-sided, so a corridor arriving mid-run needs no shader the first one lacks.

## Deploying
```bash
./tools/deploy.sh
```
It builds, copies `dist/` and `vercel.json` into `.deploy/last-car-down` (where the Vercel project link lives) and deploys that folder to production, so only the built game is uploaded (about 77 MB), never the asset sources. `vercel.json` caches the hashed scripts for a year; everything else revalidates, so a redeploy shows at once. The build also ships `CREDITS.md` as `credits.txt`, linked from the title screen, which carries the asset licences with the game.

## Rebuilding the assets
The built assets the game loads are in `public/`, so a fresh clone runs with `npm install` and `npm run dev`. Their sources in `assets-src/` (downloads, light bakes and the pack masters, about 2 GB) are not in the repository: `tools/fetch_assets.py` downloads them again, and the steps below rebuild the rest.

Python 3.11 venv in `tools/.venv` with bpy 4.5, numpy, scipy, pillow, soundfile, kokoro-onnx and imageio-ffmpeg.

| Step | Script |
|---|---|
| Download scans and avatars into `assets-src/` | `tools/fetch_assets.py` |
| Wear masks | `tools/make_masks.py` |
| Model the cab, the shared corridor shell and one corridor's dressing (`tools/dress_geo.py`, `tools/dress_env.py`) | `LCD_VARIANT=<corridor> tools/build_env.py` |
| Export and bake that corridor's light (Cycles, Metal) | `LCD_VARIANT=<corridor> tools/bake_env.py 48` |
| Pack surface textures | `tools/pack_textures.py` |
| Avatars and motion | `tools/convert_avatar.py`, `tools/convert_anims.py` |
| Every sound and voice (`public/assets/audio`) | `tools/.venv/bin/python -I tools/make_audio.py [step ...]` |
| Compress the models (meshopt; prop textures to KTX2 and 512 px) | `node tools/pack/pack.mjs [filter]` |
| Compress the people's and two surfaces' colour and normal maps to KTX2 | `node tools/pack/ktx.mjs [filter]` |

`<corridor>` is `residential`, `laundry`, `flooded` or `burned`; run both of its steps once for each.

The two compression steps keep their own masters: the first run of each moves the uncompressed originals into `assets-src/glb` and `assets-src/webp`, and every later run packs from there. So after rebuilding an avatar or a corridor, put the new file in `assets-src/glb` (or the new texture in `assets-src/webp`) and run the step again.
