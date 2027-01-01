import type { Cast } from '../render/cast';
import type { World } from '../render/world';
import type { Ending } from '../sim/sim';
import { dailySeed } from '../sim/plan';
import { Director } from './director';
import { Engine } from '../audio/engine';
import { Soundscape } from '../audio/soundscape';
import { captions } from './captions';
import { best, loadSettings, recordBest, saveSettings, type Settings } from './settings';
import { Governor } from './quality';
import { drawCard, save, share } from './card';

const TITLES: Record<Ending, string> = { gotIn: 'SOMETHING GOT IN', alone: 'YOU REACHED THE LOBBY ALONE', some: 'YOU REACHED THE LOBBY', everyone: 'EVERYONE LIVED', blind: 'EVERYONE LIVED, AND YOU NEVER LOOKED' };
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const QUALITY = ['Low', 'Medium', 'High', 'Highest'];
type Mode = 'title' | 'playing' | 'paused' | 'result';
type Panel = 'warn' | 'card' | 'settings' | 'pause' | 'result';

/** everything outside the lift: menus, settings, pausing, the result card, input, and picking the picture quality */
export class Game {
  director: Director; mode: Mode = 'title'; readonly audio = new Engine(); readonly sound = new Soundscape(this.audio, captions(el('captions')));
  readonly settings: Settings = loadSettings(); readonly governor: Governor;
  private pressed = false; private drag: { x: number; y: number; lx: number; ly: number } | null = null; private last = 0; private panel: Panel | null = null; private back: Panel | null = null;
  private shot: HTMLCanvasElement | null = null; private card: HTMLCanvasElement | null = null; private resultAt = 0; private dirty = true;
  readonly coarse = matchMedia('(pointer: coarse)').matches;
  get running() { return this.mode === 'playing'; }

  constructor(readonly world: World, private cast: Cast, public seed: number, private opt: { live: boolean }) {
    this.governor = new Governor(this.coarse ? 1 : 3, this.coarse ? 1000 / 30 : 1000 / 60);
    this.applySettings(); world.setQuality(this.governor.tier); this.director = this.fresh(seed); this.carLabel();
    this.wireMenus(); this.wireInput();
    if (opt.live) world.gl.setAnimationLoop((now) => this.loop(now));
  }
  /** first thing the player sees: the content warning once per browser, then the title */
  open() { this.show(this.settings.warned ? 'card' : 'warn'); }

  // -------------------------------------------------------------- the run
  private fresh(seed: number) {
    const d = new Director(this.world, this.cast, seed); d.sound = this.sound; d.opts.reducedFlashing = this.settings.reducedFlashing; this.sound.reset();
    d.onEvent = (e) => { if (e.type === 'end') this.finish(e.ending); }; return d;
  }
  /** start riding: the click that starts is also the gesture that lets sound play */
  ride() {
    if (!this.audio.ready) { const s = this.director.sim.plan.stops[0]!, faces = this.director.firstFaces(); void this.audio.start().then(() => this.sound.begin({ corridor: s.corridor, faces })); }
    this.audio.pause(false);
    if (this.director.sim.ending || this.director.sim.time > 0) this.restart(this.seed);
    this.mode = 'playing'; this.show(null); this.governor.reset(); document.body.classList.add('playing'); this.world.gl.domElement.focus?.();
    // on a phone, the whole screen, held sideways, where the browser allows it (Android; an iPhone gets this from the home screen icon)
    if (this.coarse && document.fullscreenEnabled && !document.fullscreenElement) void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => (screen.orientation as ScreenOrientation & { lock?(o: string): Promise<void> }).lock?.('landscape')).catch(() => {});
  }
  restart(seed: number) { this.director.dispose(); this.seed = seed; this.world.sign('29'); this.director = this.fresh(seed); this.pressed = false; this.shot = null; this.carLabel(); }
  press() { if (this.mode === 'playing') this.pressed = true; }
  pause() { if (this.mode !== 'playing') return; this.mode = 'paused'; this.audio.pause(true); document.body.classList.remove('playing'); el('pause-car').textContent = `${this.carName()} · floor ${this.director.sim.floor || 30}`; this.show('pause'); }
  resume() { if (this.mode !== 'paused') return; this.mode = 'playing'; this.audio.pause(false); this.last = 0; this.governor.reset(); document.body.classList.add('playing'); this.show(null); }
  private quit() { this.mode = 'title'; this.audio.pause(false); this.restart(this.seed); document.body.classList.remove('playing'); this.show('card'); }

  /** advance by dt; the scene still breathes while a card is up, and an ending plays out behind the result */
  tick(dt: number) {
    const d = this.director;
    if (this.mode === 'playing' || (this.mode === 'result' && d.sim.ending)) { d.frame(dt, { close: this.pressed, monitor: this.world.monitorInView() > .93 }); this.pressed = false; }
    else if (this.mode === 'title') d.frame(0, {});
  }
  private loop(now: number) {
    const ms = this.last ? now - this.last : 0, dt = Math.min(.05, ms / 1000); this.last = now; if (document.hidden) return;
    if (this.mode === 'paused') { if (this.dirty) { this.world.draw(0); this.dirty = false; } return; }
    if (this.mode === 'playing' && ms) this.governor.frame(ms);
    // a new tier waits for the doors to be shut, where a moment's rebuild is not seen
    if (this.governor.waiting && (this.mode !== 'playing' || this.director.sim.phase === 'descend')) { this.world.setQuality(this.governor.tier); this.governor.applied(); this.qualityNote(); }
    this.tick(dt); this.world.draw(dt); this.capture();
  }
  /** keep the moment worth sharing: the face in the light, or the lobby doors opening on whoever made it */
  private capture() {
    const s = this.director.sim; if (this.shot && !(s.phase === 'caught' && this.shot.dataset.k !== 'face')) return;
    const want = s.phase === 'caught' ? (s.t > 6 ? 'face' : '') : s.phase === 'lobby' && s.t > 2.2 ? 'lobby' : ''; if (!want || this.shot?.dataset.k === want) return;
    const src = this.world.gl.domElement, k = 1200 / src.width, c = document.createElement('canvas'); c.width = 1200; c.height = Math.round(src.height * k);
    c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height); c.dataset.k = want; this.shot = c;   // same task as the draw, so the buffer is still there
  }
  private finish(e: Ending) {
    const s = this.director.sim; this.mode = 'result'; document.body.classList.remove('playing'); this.resultAt = performance.now();
    if (!this.shot) { const src = this.world.gl.domElement, c = document.createElement('canvas'); c.width = 1200; c.height = Math.round(src.height * 1200 / src.width); this.world.draw(0); c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height); this.shot = c; }
    const prior = best(this.seed), beat = recordBest(this.seed, s.saved), line = this.lineFor(e);
    el('r-title').textContent = TITLES[e]; el('r-line').textContent = line;
    el('r-saved').textContent = `${s.saved}/12`; el('r-left').textContent = String(s.abandoned); el('r-fast').textContent = Number.isFinite(s.fastest) ? `${s.fastest.toFixed(2)} s` : '—'; el('r-seed').textContent = this.isDaily() ? 'TONIGHT' : `#${this.seed}`;
    el('r-best').textContent = prior === null ? '' : beat ? `A NEW BEST FOR THIS CAR (WAS ${prior})` : `BEST FOR THIS CAR: ${prior} SAVED`;
    // the card is drawn after this frame and encoded off the main thread: done inline, it held the last frame of the run for 400 ms
    const data = { title: TITLES[e], line, saved: s.saved, left: s.abandoned, fastest: s.fastest, car: this.carName().toUpperCase(), shot: this.shot }; this.card = null;
    setTimeout(() => { const c = drawCard(data); this.card = c; c.toBlob((b) => { if (!b || this.card !== c) return; const img = el<HTMLImageElement>('shot'); if (img.src.startsWith('blob:')) URL.revokeObjectURL(img.src); img.src = URL.createObjectURL(b); }, 'image/jpeg', .86); }, 0);
    // the ending keeps playing behind the card for a moment before it comes up
    setTimeout(() => { if (this.mode === 'result') this.show('result'); }, e === 'gotIn' ? 600 : 1400);
  }
  private lineFor(e: Ending) {
    const s = this.director.sim, n = s.saved;
    switch (e) {
      case 'gotIn': return `It came in on floor ${s.floor}. ${n ? `${n} ${n === 1 ? 'person was' : 'people were'} in the car with you.` : 'You were alone with it.'}`;
      case 'alone': return 'Nobody else made it down.';
      case 'some': return `${n} ${n === 1 ? 'person' : 'people'} made it down with you. ${s.abandoned} didn't.`;
      case 'everyone': return 'All twelve made it down.';
      case 'blind': return 'All twelve made it down, and you never once checked the monitor.';
    }
  }

  // -------------------------------------------------------------- cars (seeds)
  private isDaily() { return this.seed === dailySeed(new Date()); }
  private carName() { if (!this.isDaily()) return `Car #${this.seed}`; const d = new Date(); return `Tonight's car · ${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${d.getUTCFullYear()}`; }
  private carLabel() {
    el('car').textContent = this.carName().toUpperCase(); el('newcar').textContent = this.isDaily() ? 'ride a different car' : "back to tonight's car";
    const u = new URL(location.href); if (this.isDaily()) u.searchParams.delete('seed'); else u.searchParams.set('seed', String(this.seed)); history.replaceState(null, '', u);
  }
  private link() { const u = new URL(location.href); u.search = ''; if (!this.isDaily()) u.searchParams.set('seed', String(this.seed)); return u.toString(); }
  private otherCar() { return this.isDaily() ? 1 + Math.floor(Math.random() * 999_998) : dailySeed(new Date()); }

  // -------------------------------------------------------------- settings
  private applySettings() {
    const s = this.settings; this.audio.volume(s.volume); this.sound.opts.captions = s.captions; this.sound.opts.reducedScares = s.reducedScares; el('captions').hidden = !s.captions;
    if (this.director) this.director.opts.reducedFlashing = s.reducedFlashing;
    if (s.quality === 'auto') { if (!this.governor.adjusting) this.governor.adapt(); } else { this.governor.hold(s.quality); this.world.setQuality(s.quality); }
    this.qualityNote();
  }
  private qualityNote() { el('s-quality-note').textContent = this.settings.quality === 'auto' ? `Chosen from how fast your device draws. Now: ${QUALITY[this.world.quality]}.` : ''; }
  private syncForm() {
    const s = this.settings; el<HTMLInputElement>('s-volume').value = String(Math.round(s.volume * 100)); el<HTMLInputElement>('s-captions').checked = s.captions;
    el<HTMLInputElement>('s-scares').checked = s.reducedScares; el<HTMLInputElement>('s-flash').checked = s.reducedFlashing; el<HTMLSelectElement>('s-quality').value = String(s.quality); this.qualityNote();
  }
  private readForm() {
    const s = this.settings, q = el<HTMLSelectElement>('s-quality').value; s.volume = Number(el<HTMLInputElement>('s-volume').value) / 100; s.captions = el<HTMLInputElement>('s-captions').checked;
    s.reducedScares = el<HTMLInputElement>('s-scares').checked; s.reducedFlashing = el<HTMLInputElement>('s-flash').checked; s.quality = q === 'auto' ? 'auto' : (Number(q) as 0 | 1 | 2 | 3);
    saveSettings(s); this.applySettings();
  }

  // -------------------------------------------------------------- panels
  private show(p: Panel | null) {
    for (const id of ['warn', 'card', 'settings', 'pause', 'result'] as const) el(id).classList.toggle('off', id !== p);
    this.panel = p; this.dirty = true; document.body.classList.toggle('menu', !!p);
    const first: Partial<Record<Panel, string>> = { warn: 'warn-ok', card: 'ride', settings: 's-done', pause: 'resume', result: 'again' };
    if (p && first[p]) requestAnimationFrame(() => el(first[p]!).focus({ preventScroll: true }));
  }
  private settingsFrom(from: Panel) { this.back = from; this.syncForm(); this.show('settings'); }
  private wireMenus() {
    const on = (id: string, f: () => void) => el(id).addEventListener('click', f);
    on('warn-ok', () => { this.settings.warned = true; saveSettings(this.settings); this.show('card'); });
    on('warn-opts', () => this.settingsFrom('warn'));
    on('ride', () => this.ride()); on('opts', () => this.settingsFrom('card'));
    on('newcar', () => { this.restart(this.otherCar()); });
    on('s-done', () => { this.readForm(); this.show(this.back ?? 'card'); });
    for (const id of ['s-volume', 's-captions', 's-scares', 's-flash', 's-quality']) el(id).addEventListener('input', () => this.readForm());
    on('resume', () => this.resume()); on('p-opts', () => this.settingsFrom('pause')); on('quit', () => this.quit());
    on('again', () => { if (performance.now() - this.resultAt > 900) this.ride(); });
    on('other', () => { if (performance.now() - this.resultAt > 900) { this.restart(this.otherCar()); this.ride(); } });
    on('save', () => { if (this.card) save(this.card, `last-car-down-${this.seed}.png`); });
    on('share', async () => {
      if (!this.card) return; const s = this.director.sim, text = `LAST CAR DOWN, ${this.carName().toLowerCase()}: ${s.saved} of 12 saved.`;
      const r = await share(this.card, text, this.link());
      if (r === 'unsupported') { try { await navigator.clipboard.writeText(`${text} ${this.link()}`); el('share').textContent = 'Link copied'; } catch { save(this.card, `last-car-down-${this.seed}.png`); } }
    });
    el('hold').addEventListener('click', () => this.pause());
  }
  private wireInput() {
    const world = this.world, c = world.gl.domElement;
    el('thumb').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.press(); });
    addEventListener('keydown', (e) => {
      if (e.code === 'Escape') { e.preventDefault(); if (this.mode === 'playing') this.pause(); else if (this.panel === 'settings') el('s-done').click(); else if (this.mode === 'paused') this.resume(); return; }
      if (e.code !== 'Space' && e.code !== 'Enter') return;
      if (this.mode === 'playing') { e.preventDefault(); if (!e.repeat && e.code === 'Space') this.press(); return; }
      // on a menu, Space and Enter belong to whichever button has focus
      if (document.activeElement instanceof HTMLButtonElement || document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLSelectElement) return;
      if (this.panel === 'card' && e.code === 'Space' && !e.repeat) { e.preventDefault(); this.ride(); }
    });
    c.addEventListener('pointerdown', (e) => { if (this.mode !== 'playing') return; if (world.onButton(e.clientX, e.clientY)) this.press(); else if (e.pointerType !== 'mouse') this.drag = { x: e.clientX, y: e.clientY, lx: world.look.x, ly: world.look.y }; });
    addEventListener('pointermove', (e) => {
      if (this.mode !== 'playing') return; const l = world.look, cl = (v: number) => Math.max(-1, Math.min(1, v));
      if (e.pointerType === 'mouse') { const x = (e.clientX / innerWidth) * 2 - 1, y = 1 - (e.clientY / innerHeight) * 2; l.x = Math.sign(x) * Math.abs(x) ** 1.35; l.y = Math.sign(y) * Math.abs(y) ** 1.35; c.style.cursor = world.onButton(e.clientX, e.clientY) ? 'pointer' : 'default'; }
      else if (this.drag) { l.x = cl(this.drag.lx - ((e.clientX - this.drag.x) / innerWidth) * 2.4); l.y = cl(this.drag.ly + ((e.clientY - this.drag.y) / innerHeight) * 2.4); }
    });
    for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => (this.drag = null));
    // the tab or window losing focus pauses the run; a hidden tab also stops drawing
    // (not when a test script steps the game by hand: headless pages report focus changes of their own)
    document.addEventListener('visibilitychange', () => { this.last = 0; if (document.hidden && this.opt.live) this.pause(); });
    addEventListener('blur', () => { if (this.opt.live) this.pause(); });
    addEventListener('resize', () => (this.dirty = true));
    // a phone turned upright gets the "turn it sideways" card, so the ride waits behind it
    matchMedia('(orientation: portrait)').addEventListener('change', (e) => { if (e.matches && this.coarse) this.pause(); });
  }
}
