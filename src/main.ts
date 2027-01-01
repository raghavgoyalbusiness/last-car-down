import { LoadingManager, type Mesh, type MeshStandardMaterial, type Object3D } from 'three';
import { Cast, FACES } from './render/cast';
import { createWorld } from './render/world';
import { castRun } from './game/casting';
import { Game } from './game/game';
import { buildRun, dailySeed } from './sim/plan';

const q = new URLSearchParams(location.search), boot = document.getElementById('boot')!, canvas = document.getElementById('view') as HTMLCanvasElement;

/** something the player can't play through: what happened, in plain words, and the one thing to do about it */
function fault(title: string, text: string, action?: { label: string; run: () => void }) {
  document.getElementById('fault')?.remove(); document.body.classList.remove('playing');
  for (const id of ['warn', 'card', 'settings', 'pause', 'result']) document.getElementById(id)?.classList.add('off');   // nothing left to press behind it
  const d = document.createElement('div'); d.id = 'fault'; d.className = 'cover'; d.setAttribute('role', 'alert'); d.style.zIndex = '20'; d.style.background = '#000';
  const h = document.createElement('h2'); h.textContent = title; const p = document.createElement('p'); p.className = 'ink'; p.textContent = text; d.append(h, p);
  if (action) { const b = document.createElement('button'); b.className = 'primary'; b.type = 'button'; b.textContent = action.label; b.addEventListener('click', action.run); d.append(b); setTimeout(() => b.focus(), 60); }
  document.body.append(d); boot.classList.add('off');
}
async function main() {
  const manager = new LoadingManager(); let loading = true; manager.onProgress = (_u, n, t) => { if (loading) boot.textContent = `LOADING ${Math.round((n / t) * 100)}%`; };
  // phones: pictures at most 1024 px (a quarter of the video memory; a phone browser closes a page that runs out). ?tex= to force a cap
  const maxTex = q.has('tex') ? Number(q.get('tex')) : matchMedia('(pointer: coarse)').matches ? 1024 : undefined;
  const world = await createWorld(canvas, manager, { mpx: q.has('mpx') ? Number(q.get('mpx')) : undefined, maxTex }), cast = new Cast(world); await cast.init(); const dbg: Record<string, unknown> = { world, cast };
  if (q.has('still')) { const { still } = await import('./dev/still'); dbg.person = await still(world, cast, q); document.getElementById('card')!.remove(); }
  else { const seed = q.has('seed') ? Number(q.get('seed')) >>> 0 : dailySeed(new Date()); await cast.load(castRun(buildRun(seed))[0]![0]!.face); dbg.game = new Game(world, cast, seed, { live: !q.has('manual') }); }
  // build every shader before the card goes up: in parallel for everything in the scene (other layers included), then one real frame for
  // what only a real frame builds
  if (dbg.game) { await (dbg.game as Game).director.firstReady(); world.feeder.flush(); (dbg.game as Game).director.primeNow(); }
  // the hair's shadow-pass shader (it reads the hair texture for its alpha test) is built only by drawing visible hair: make sure the
  // rehearsal has some, even when the first stop's person is hooded or has none, or it compiles for most of a tenth of a second mid-run
  const hair: Object3D[] = []; world.scene.traverse((o) => { const m = (o as Mesh).material as MeshStandardMaterial | undefined; if (m?.name === 'hair') hair.push(o); });
  // likewise a hood. These stand-ins stay, hidden, for good: three deletes a shader once nothing uses it, and the next person needing
  // it would build it again mid-run
  const first = castRun(buildRun((dbg.game as Game | undefined)?.seed ?? 1))[0]?.[0]?.face ?? FACES[0]!.id;
  const keep = [await cast.spawn(first, { hood: [.055, .055, .06], cloth: [.42, .42, .42] })]; if (!hair.length) keep.push(await cast.spawn(FACES.find((f) => f.hair)!.id));
  keep.forEach((p, i) => p.root.position.set(.5 - i, 0, -6));
  const hidden = hair.filter((o) => !o.visible); hidden.forEach((o) => (o.visible = true));
  await Promise.all([world.warm(world.scene), world.warmShadows()]); world.feeder.flush(); world.rehearse(); hidden.forEach((o) => (o.visible = false));
  for (const p of keep) p.root.userData.off = true;
  // three finishes each shader program on its first use (error checks, uniform lookups: calls that wait on the GPU process, 80 ms or
  // more for a big one mid-game); do that here for every one built so far
  while (world.finishPrograms());
  (dbg.game as Game | undefined)?.open();
  Object.assign(window as object, { __lcd: dbg }); loading = false; boot.classList.add('off'); setTimeout(() => boot.remove(), 900); document.documentElement.dataset.ready = '1';
}
// the graphics context can be taken away (a phone reclaiming memory, a driver reset); the pictures sent to the GPU go with it, so the
// way back is a fresh start
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault(); ((window as { __lcd?: { game?: Game } }).__lcd?.game)?.pause();
  fault('THE LIGHTS WENT OUT', 'The graphics were reset, so this ride has to start again from the top floor.', { label: 'Start again', run: () => location.reload() });
});
main().catch((e) => {
  console.error(e); const m = String((e as Error)?.message ?? e);
  if (/webgl|context/i.test(m)) fault('THIS BROWSER CAN\'T RUN IT', 'LAST CAR DOWN needs WebGL 2, which this browser or device has turned off or doesn\'t have. A current Chrome, Edge, Firefox or Safari will run it.');
  else fault('COULDN\'T LOAD', 'Part of the game didn\'t arrive. Check the connection and try again.', { label: 'Try again', run: () => location.reload() });
});
