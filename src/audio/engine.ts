import { Howl, Howler } from 'howler';

/** what tools/make_audio.py wrote: every sound's length, its loop points if it loops, and the words if it speaks */
export interface Manifest { sounds: Record<string, { d: number; loop?: [number, number]; text?: string }>; voices: Record<string, Record<'walk' | 'run' | 'thanks' | 'left', string[]>> }
export type Bus = 'cab' | 'corr' | 'amb';
export interface Pos { x: number; y: number; z: number }
export interface Voice { readonly name: string; /** how loud it is right now, 0..1; only for sounds played with `meter` */ level(): number; at(p: Pos): void; gain(v: number, over?: number): void; rate(v: number): void; stop(over?: number): void; readonly ended: boolean }

const URL_ = (n: string) => `assets/audio/${n}.mp3`;
/** the car's own fittings, played through Howler */
export const FIXED = ['press', 'clunk', 'ding', 'sting'];
/** an impulse response: decaying noise, darker as it fades. Synthesised so no recording is needed */
function room(ctx: BaseAudioContext, seconds: number, bright: number) {
  const n = Math.floor(ctx.sampleRate * seconds), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); let lp = 0; for (let i = 0; i < n; i++) { const k = i / n, a = Math.exp(-k * 6.5) * (i < 64 ? i / 64 : 1), f = bright * (1 - .85 * k); lp += f * ((Math.random() * 2 - 1) - lp); d[i] = lp * a; } }
  return b;
}

/**
 * Howler owns the audio context: it creates it, unlocks it on the first gesture, suspends it when idle and carries the master volume.
 * On top of that context, everything placed in space goes through Web Audio HRTF panners and one of three buses:
 *  - corr: the corridor, muffled through the steel doors when they are shut, with a long concrete tail;
 *  - cab: inside the car, a short tight steel ring;
 *  - amb: ambience beds, which is what the silence before a late reveal turns down.
 * The cab's own fixed sounds (button, counter, bell) are plain Howls.
 */
export class Engine {
  ctx!: AudioContext; man!: Manifest; ready = false; private starting = false; private end!: AudioNode;
  private buf = new Map<string, AudioBuffer>(); private loading = new Map<string, Promise<AudioBuffer | null>>(); private howls = new Map<string, Howl>();
  private out!: GainNode; private bus!: Record<Bus, GainNode>; private muffle!: BiquadFilterNode; private corrOut!: GainNode; private ambOut!: GainNode;

  /** call from inside a click or key press */
  async start() {
    // Howler would suspend the context after 30 s without one of its own sounds playing, and take the beds below with it
    // The first Howl unlocks audio, and where the device runs at other than 44.1 kHz Howler then throws its context away and makes a new one.
    // So make the cab's fixed sounds first, and only then build on whatever context Howler kept.
    if (this.ready || this.starting) return; this.starting = true; Howler.autoSuspend = false; Howler.volume(Howler.volume()); this.fixedLoad(FIXED); const ctx = (this.ctx = Howler.ctx); if (ctx.state !== 'running') await ctx.resume().catch(() => {});
    // Everything, Howler's own sounds too, ends in a limiter and then a soft clip that is straight below 0.8 and can never pass 1:
    // a chase, the counter and the doors landing together stay clean, and the transients the compressor is too slow for are caught
    const g = () => ctx.createGain(); this.out = g(); const M = Howler.masterGain, lim = ctx.createDynamicsCompressor(), clip = ctx.createWaveShaper(), pre = g();
    lim.threshold.value = -6; lim.knee.value = 3; lim.ratio.value = 20; lim.attack.value = .002; lim.release.value = .2;
    const n = 2048, curve = new Float32Array(n); for (let i = 0; i < n; i++) { const v = (i / (n - 1) * 2 - 1) * 2, a = Math.abs(v); curve[i] = Math.sign(v) * (a < .8 ? a : .8 + .2 * Math.tanh((a - .8) / .2)); }
    clip.curve = curve; clip.oversample = '2x'; pre.gain.value = .5; M.disconnect(); M.connect(lim); lim.connect(pre); pre.connect(clip); clip.connect(ctx.destination); this.end = clip;
    this.out.connect(M);
    // the corridor: dry through the door filter, plus a long wet tail that is also muffled
    const corr = g(); this.muffle = ctx.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.Q.value = .5; this.corrOut = g();
    const cv = ctx.createConvolver(); cv.buffer = room(ctx, 2.2, .55); const cw = g(); cw.gain.value = .42;
    corr.connect(this.muffle); corr.connect(cv); cv.connect(cw); cw.connect(this.muffle); this.muffle.connect(this.corrOut); this.corrOut.connect(this.out);
    const cab = g(), kv = ctx.createConvolver(); kv.buffer = room(ctx, .42, .8); const kw = g(); kw.gain.value = .22; cab.connect(this.out); cab.connect(kv); kv.connect(kw); kw.connect(this.out);
    const amb = g(); this.ambOut = g(); amb.connect(this.ambOut); this.ambOut.connect(this.out);
    this.bus = { corr, cab, amb }; this.doors(0);
    const l = ctx.listener; if (l.positionX) { l.positionX.value = 0; l.positionY.value = 1.62; l.positionZ.value = 1.45; }
    this.man = await fetch('assets/audio/sounds.json').then((r) => r.json() as Promise<Manifest>); this.ready = true;
  }
  /** fetch and decode now, so the first play is instant */
  load(names: string[]) { return Promise.all(names.map((n) => this.get(n))); }
  private get(n: string): Promise<AudioBuffer | null> {
    const b = this.buf.get(n); if (b) return Promise.resolve(b); let p = this.loading.get(n);
    if (!p) { p = fetch(URL_(n)).then((r) => r.arrayBuffer()).then((a) => this.ctx.decodeAudioData(a)).then((x) => { this.buf.set(n, x); return x; }).catch(() => null); this.loading.set(n, p); }
    return p;
  }
  has(n: string) { return this.buf.has(n); }
  len(n: string) { return this.man?.sounds[n]?.d ?? 0; }

  /** how open the doors are, 0..1: shut doors keep the lows and lose everything else */
  doors(k: number) { if (!this.muffle) return; const t = this.ctx.currentTime, f = 380 * Math.pow(18000 / 380, k * k); this.muffle.frequency.setTargetAtTime(f, t, .04); this.corrOut.gain.setTargetAtTime(.45 + .55 * k, t, .05); }
  /** the beds' level: the silence before a late reveal pulls this right down */
  ambience(v: number, over = .8) { if (this.ambOut) this.ambOut.gain.setTargetAtTime(v, this.ctx.currentTime, over / 3); }
  /** everything, for the lights going out */
  master(v: number, over = .05) { if (this.out) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, over / 3); }
  listener(p: Pos, f: Pos, u: Pos) {
    const l = this.ctx?.listener; if (!l) return; const t = this.ctx.currentTime;
    if (l.positionX) { l.positionX.setTargetAtTime(p.x, t, .02); l.positionY.setTargetAtTime(p.y, t, .02); l.positionZ.setTargetAtTime(p.z, t, .02); l.forwardX.setTargetAtTime(f.x, t, .02); l.forwardY.setTargetAtTime(f.y, t, .02); l.forwardZ.setTargetAtTime(f.z, t, .02); l.upX.setTargetAtTime(u.x, t, .02); l.upY.setTargetAtTime(u.y, t, .02); l.upZ.setTargetAtTime(u.z, t, .02); }
    else { l.setPosition(p.x, p.y, p.z); l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z); }
  }

  /** a buffer played through a bus, in space if `pos` is given. Not loaded yet: silently nothing (the caller never waits on sound) */
  play(name: string, o: { bus?: Bus; pos?: Pos; gain?: number; rate?: number; loop?: boolean; delay?: number; ref?: number; offset?: number; meter?: boolean } = {}): Voice | null {
    const b = this.buf.get(name); if (!this.ready || !b) { if (this.ready) void this.get(name); return null; }
    const ctx = this.ctx, s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; s.playbackRate.value = o.rate ?? 1; g.gain.value = o.gain ?? 1;
    const lp = this.man.sounds[name]?.loop; if (o.loop && lp) { s.loop = true; const extra = b.duration - (lp[1] + 2 * lp[0]), pad = extra > .02 ? 1105 / 44100 : 0; s.loopStart = lp[0] + pad; s.loopEnd = lp[0] + pad + lp[1]; } else if (o.loop) s.loop = true;
    let p: PannerNode | null = null;
    if (o.pos) { p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = o.ref ?? 1; p.rolloffFactor = 1.1; p.maxDistance = 60; s.connect(g); g.connect(p); p.connect(this.bus[o.bus ?? 'corr']); }
    else { s.connect(g); g.connect(this.bus[o.bus ?? 'cab']); }
    const v = { name, ended: false } as { -readonly [K in keyof Voice]: Voice[K] };
    let an: AnalyserNode | null = null, ab: Float32Array<ArrayBuffer> | null = null; if (o.meter) { an = ctx.createAnalyser(); an.fftSize = 512; ab = new Float32Array(512); s.connect(an); }
    v.level = () => { if (!an || !ab) return 0; an.getFloatTimeDomainData(ab); let q = 0; for (let i = 0; i < ab.length; i++) q += ab[i]! * ab[i]!; return Math.min(1, Math.sqrt(q / ab.length) * 5.5); };
    v.at = (q) => { if (!p) return; const t = ctx.currentTime; if (p.positionX) { p.positionX.setTargetAtTime(q.x, t, .015); p.positionY.setTargetAtTime(q.y, t, .015); p.positionZ.setTargetAtTime(q.z, t, .015); } else p.setPosition(q.x, q.y, q.z); };
    if (o.pos) { if (p!.positionX) { p!.positionX.value = o.pos.x; p!.positionY.value = o.pos.y; p!.positionZ.value = o.pos.z; } else p!.setPosition(o.pos.x, o.pos.y, o.pos.z); }
    v.gain = (x, over = .05) => g.gain.setTargetAtTime(x, ctx.currentTime, Math.max(.005, over / 3));
    v.rate = (x) => s.playbackRate.setTargetAtTime(x, ctx.currentTime, .05);
    v.stop = (over = .05) => { if (v.ended) return; v.ended = true; g.gain.setTargetAtTime(0, ctx.currentTime, Math.max(.005, over / 3)); s.stop(ctx.currentTime + over + .1); };
    s.onended = () => { v.ended = true; s.disconnect(); g.disconnect(); p?.disconnect(); an?.disconnect(); };
    const loopStart = o.loop && lp ? s.loopStart : 0; s.start(ctx.currentTime + (o.delay ?? 0), loopStart + (o.offset ?? 0) % Math.max(.01, lp?.[1] ?? b.duration));
    return v as Voice;
  }
  /** the car's own fixed fittings: plain Howler sounds */
  fixed(name: string, vol = 1, rate = 1) {
    if (!this.ctx) return; let h = this.howls.get(name); if (!h) { h = new Howl({ src: [URL_(name)], volume: vol, preload: true }); this.howls.set(name, h); }
    const id = h.play(); h.volume(vol, id); h.rate(rate, id);
  }
  /** preload the fixed fittings so the first press is not silent */
  fixedLoad(names: string[]) { for (const n of names) if (!this.howls.has(n)) this.howls.set(n, new Howl({ src: [URL_(n)], preload: true })); }
  /** the whole mix, after the master volume: for checks that need to listen */
  get mix(): AudioNode { return this.end; }
  volume(v: number) { Howler.volume(v); }
  mute(m: boolean) { Howler.mute(m); }
  /** stop the audio clock, so every sound picks up where it was; resumed on a user gesture or on return */
  pause(p: boolean) { const c = Howler.ctx as AudioContext | undefined; if (!c) return; if (p) { if (c.state === 'running') void c.suspend(); } else if (c.state !== 'closed') void c.resume(); }
}
