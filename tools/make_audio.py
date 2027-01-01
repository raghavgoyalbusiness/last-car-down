# Builds every sound in the game into public/assets/audio, plus sounds.json describing them.
# Most of it is synthesised here with numpy; footsteps and a few metal hits come from Kenney's CC0 packs; voices are spoken by
# Kokoro-82M (Apache-2.0) from lines written for this game.  Run:  tools/.venv/bin/python -I tools/make_audio.py
import json, os, subprocess, sys
import numpy as np, soundfile as sf
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public/assets/audio'); os.makedirs(OUT, exist_ok=True)
KEN = os.path.join(ROOT, 'assets-src/kenney')
import imageio_ffmpeg; FF = imageio_ffmpeg.get_ffmpeg_exe()
SR = 44100
R = np.random.default_rng(1309)
MAN = {'sounds': {}, 'voices': {}}

# ------------------------------------------------------------------ helpers
def t_(d): return np.arange(int(d * SR)) / SR
def noise(d): return R.standard_normal(int(d * SR))
def sos(kind, f, order=2): return signal.butter(order, f, btype=kind, fs=SR, output='sos')
def bp(x, lo, hi, o=2): return signal.sosfilt(sos('bandpass', [lo, hi], o), x)
def lp(x, f, o=2): return signal.sosfilt(sos('lowpass', f, o), x)
def hp(x, f, o=2): return signal.sosfilt(sos('highpass', f, o), x)
def reso(x, f, q):                      # a single ringing mode
    b, a = signal.iirpeak(f, q, fs=SR); return signal.lfilter(b, a, x)
def brown(d): n = np.cumsum(noise(d)); n -= signal.savgol_filter(n, 4001, 1); return n / (np.abs(n).max() + 1e-9)
def env_exp(n, tau): return np.exp(-np.arange(n) / (tau * SR))
def ad(n, a, d):                        # attack then exponential decay
    e = env_exp(n, d); k = int(a * SR); e[:k] *= np.linspace(0, 1, k) if k else 1; return e
def fit(x, n): return np.pad(x, (0, max(0, n - len(x))))[:n]
def at(buf, x, t, g=1.0):               # mix x into buf at time t
    i = int(t * SR); j = min(len(buf), i + len(x)); buf[i:j] += x[:j - i] * g
def norm(x, peak=.89): return x * (peak / (np.abs(x).max() + 1e-9))
def rmsn(x, rms): return x * (rms / (np.sqrt(np.mean(x ** 2)) + 1e-9))
def fade(x, a=.004, b=.02):
    x = x.copy(); ka, kb = int(a * SR), int(b * SR)
    if ka: x[:ka] *= np.linspace(0, 1, ka)
    if kb: x[-kb:] *= np.linspace(1, 0, kb)
    return x
def kenney(path, rate=1.0):
    x, sr = sf.read(os.path.join(KEN, path), dtype='float32', always_2d=True); x = x.mean(1)
    n = int(len(x) * SR / sr / rate); x = signal.resample(x, n) if n != len(x) else x
    i = np.argmax(np.abs(x) > .02 * np.abs(x).max()); return x[max(0, i - 20):]
def mix(a, b, g=1.0): n = max(len(a), len(b)); return fit(a, n) + fit(b, n) * g
def resample(x, k): return signal.resample(x, int(len(x) / k))

def enc(name, x, sr=SR, kbps=96):
    pcm = np.clip(x, -1, 1).astype('<f4').tobytes()
    subprocess.run([FF, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', os.path.join(OUT, name + '.mp3')], input=pcm, check=True)
def one(name, x, peak=.89, kbps=96, a=.004):
    x = fade(norm(x, peak), a); enc(name, x, SR, kbps); MAN['sounds'][name] = {'d': round(len(x) / SR, 3)}
def loop(name, x, rms=.12, kbps=96, margin=.12):
    """x is longer than the loop by 1 s: its last second is crossfaded over its first, so the body loops without a seam.
    The file carries `margin` of wrapped audio either side so decoder padding never lands inside the loop."""
    F = SR; body = x[:-F].copy(); w = np.sin(np.linspace(0, np.pi / 2, F)) ** 2; body[:F] = body[:F] * w + x[-F:] * (1 - w)
    body = rmsn(body, rms); m = int(margin * SR); f = np.concatenate([body[-m:], body, body[:m]])
    enc(name, f, SR, kbps); MAN['sounds'][name] = {'d': round(len(f) / SR, 4), 'loop': [round(m / SR, 5), round(len(body) / SR, 5)]}

def saw(f, n, ph=0.):  # band-limited enough at these pitches
    p = (np.cumsum(np.broadcast_to(f, (n,)) / SR) + ph) % 1; return 2 * p - 1

# ------------------------------------------------------------------ the car
def hum():
    d = 9; tt = t_(d); f = 50 * (1 + .004 * np.sin(2 * np.pi * .23 * tt))
    ph = 2 * np.pi * np.cumsum(f) / SR; x = sum(a * np.sin(k * ph + k) for k, a in ((1, 1), (2, .55), (3, .32), (4, .12), (6, .08)))
    x = x * (.8 + .2 * np.sin(2 * np.pi * 1.7 * tt)) * .5 + lp(brown(d), 160) * .9 + bp(noise(d), 700, 1100) * .03 * (1 + np.sin(2 * np.pi * .4 * tt))
    rat = np.zeros_like(x)
    for _ in range(40): at(rat, reso(noise(.03) * ad(int(.03 * SR), .001, .006), R.uniform(900, 2400), 18), R.uniform(0, d - .1), R.uniform(.05, .2))
    loop('hum', x + rat, .14)
def buzz():
    d = 5; tt = t_(d); x = np.abs(np.sin(2 * np.pi * 60 * tt)) - .63; x = bp(x, 140, 3200) * (1 + .15 * np.sin(2 * np.pi * 3.1 * tt)) + hp(noise(d), 7000) * .02
    for _ in range(25): at(x, bp(noise(.012), 1500, 7000) * ad(int(.012 * SR), .0005, .003), R.uniform(0, d), R.uniform(.2, .6))
    loop('buzz', x, .10)
def crackle():
    d = .45; x = np.zeros(int(d * SR))
    for _ in range(26): at(x, bp(noise(.008), 900, 7000) * ad(int(.008 * SR), .0003, .002), R.uniform(0, d - .05) ** 1.4 / d ** .4, R.uniform(.3, 1))
    x += bp(noise(d), 100, 400) * ad(len(x), .002, .08) * .4; one('crackle', x)
def groans():
    for i in range(3):
        d = R.uniform(2.8, 3.6); n = int(d * SR); tt = t_(d); sw = np.sin(np.pi * tt / d) ** 1.5
        rate = np.interp(tt, [0, d], [R.uniform(28, 40), R.uniform(45, 62)]) * (1 + .1 * np.sin(2 * np.pi * .9 * tt))
        imp = np.zeros(n); k = 0.
        while k < d - .02: imp[int(k * SR)] = R.uniform(.4, 1) * sw[int(k * SR)]; k += 1 / rate[int(k * SR)] * R.uniform(.7, 1.3)
        x = sum(reso(imp, f * R.uniform(.96, 1.04), 22) * g for f, g in ((112, 1), (247, .7), (389, .5), (612, .3), (1104, .15)))
        g = np.sin(2 * np.pi * np.cumsum(np.interp(tt, [0, d], [74, 59])) / SR) * sw * .25
        one(f'groan{i}', x + g + lp(noise(d), 200) * sw * .2, .7)
def ding():
    d = 2.8; n = int(d * SR); tt = t_(d); x = np.zeros(n)
    for r, a, tau in ((1, 1, 1.7), (1.003, .6, 1.4), (2.756, .45, .8), (5.404, .22, .45), (8.933, .10, .25), (.5, .25, 1.2)):
        x += a * np.sin(2 * np.pi * 1318.5 * r * tt + R.uniform(0, 6)) * env_exp(n, tau)
    s = np.zeros(n); at(s, bp(noise(.015), 2500, 9000) * ad(int(.015 * SR), .0005, .004), 0, .5); one('ding', x + s, .6)
def door(name, up, d):
    n = int(d * SR); tt = t_(d); body = np.clip(tt / .12, 0, 1) * np.clip((d - .25 - tt) / .2, 0, 1)
    f = np.interp(tt, [0, d], [70, 108] if up else [108, 72]); w = saw(f, n) + .5 * saw(f * 4.01, n)
    x = lp(w, 900) * body * .35 + lp(brown(d), 220) * body * .8
    for k in np.arange(.15, d - .3, .11): at(x, lp(noise(.03), 600) * ad(int(.03 * SR), .001, .01), k + R.uniform(-.02, .02), .25)
    rel = resample(kenney('interface-sounds/Audio/switch_003.ogg'), .6) if os.path.exists(os.path.join(KEN, 'interface-sounds/Audio/switch_003.ogg')) else noise(.01)
    at(x, lp(rel, 3000), 0, .35)
    hit = kenney('impact-sounds/Audio/impactMetal_heavy_00%d.ogg' % (1 if up else 3), .62); hit = lp(hit, 2500)
    if not up: hit = mix(hit, lp(kenney('impact-sounds/Audio/impactPlate_heavy_002.ogg', .55), 1800), .8)
    out = np.zeros(n + len(hit)); out[:n] = x; at(out, hit, d - .22, .9 if up else 1.4); one(name, out, .8)
def press():
    x = kenney('rpg-audio/Audio/metalClick.ogg', .9); y = kenney('interface-sounds/Audio/click_002.ogg', .8); n = max(len(x), len(y)); one('press', fit(x, n) + fit(lp(y, 4000), n) * .5, .6)
def clunk():
    x = kenney('impact-sounds/Audio/impactMetal_light_002.ogg', .75); y = kenney('rpg-audio/Audio/metalLatch.ogg', .9); n = max(len(x), len(y)); one('clunk', fit(lp(x, 3500), n) + fit(y, n) * .6, .6)
def pounds():
    for i, src in enumerate(('impactPlate_heavy_000', 'impactMetal_heavy_002', 'impactPlate_heavy_004')):
        x = lp(kenney(f'impact-sounds/Audio/{src}.ogg', .8), 1600); n = len(x); th = np.sin(2 * np.pi * 68 * t_(n / SR)) * env_exp(n, .09)
        one(f'pound{i}', x + th * .9, .9)
def thuds():
    for i in range(3):
        d = 3.4; n = int(d * SR); x = lp(noise(d), 110, 4) * env_exp(n, .9) * 3 + lp(noise(d), 400) * env_exp(n, .12)
        src = ('sci-fi-sounds/Audio/lowFrequency_explosion_000.ogg', 'sci-fi-sounds/Audio/lowFrequency_explosion_001.ogg', 'impact-sounds/Audio/impactWood_heavy_003.ogg')[i]
        at(x, lp(kenney(src, .55 if i < 2 else .4), 500), .0, 1.2); one(f'thud{i}', x, .9)
def breaker():
    d = 1.3; n = int(d * SR); x = lp(kenney('impact-sounds/Audio/impactMetal_heavy_000.ogg', .7), 4000)[:n]; x = fit(x, n)
    for _ in range(40): at(x, bp(noise(.01), 1200, 8000) * ad(int(.01 * SR), .0003, .002), R.uniform(0, .25), R.uniform(.3, .9))
    x += lp(noise(d), 90, 4) * env_exp(n, .25) * 2; one('breaker', x, .95)

# ------------------------------------------------------------------ rooms
def room_base(d): return lp(brown(d), 240) * .7 + bp(noise(d), 200, 900) * .02
def drip(f=None):
    d = .18; tt = t_(d); f0 = f or R.uniform(900, 2200); ph = 2 * np.pi * np.cumsum(f0 * (1 + 1.8 * tt / d)) / SR
    return np.sin(ph) * ad(len(tt), .001, .03) + bp(noise(d), 2000, 6000) * ad(len(tt), .0005, .004) * .3
def rooms():
    d = 13
    x = room_base(d); [at(x, lp(reso(noise(.05) * ad(int(.05 * SR), .001, .01), R.uniform(300, 700), 30), 2000), R.uniform(0, d - 1), R.uniform(.2, .5)) for _ in range(5)]; loop('room_residential', x, .05)
    x = room_base(d); [at(x, drip(), k + R.uniform(-.2, .2), R.uniform(.05, .12)) for k in np.arange(.3, d - .5, 1.35)]
    rat = bp(noise(d), 120, 500) * (np.sin(2 * np.pi * 7.3 * t_(d)) > .6) * .05; loop('room_laundry', x + rat, .05)
    tt = t_(d); x = room_base(d) * .6 + lp(noise(d), 700) * (.6 + .4 * np.sin(2 * np.pi * .21 * tt)) * .25 + bp(noise(d), 1500, 5000) * .05 * (1 + .8 * lp(noise(d), 3) / (np.abs(lp(noise(d), 3)).max() + 1e-9))
    for _ in range(26): at(x, drip(), R.uniform(0, d - .3), R.uniform(.04, .14))
    for _ in range(120): at(x, np.sin(2 * np.pi * np.cumsum(np.full(int(.02 * SR), R.uniform(500, 1400)) * np.linspace(1, 1.6, int(.02 * SR))) / SR) * ad(int(.02 * SR), .001, .005), R.uniform(0, d - .1), .03)
    loop('room_flooded', x, .06)
    x = room_base(d) * .7; f = 380 + 220 * np.sin(2 * np.pi * .07 * tt) + 80 * np.sin(2 * np.pi * .19 * tt); w = np.zeros(len(tt)); nz = noise(d)
    for k in range(0, len(tt), 2048): w[k:k + 2048] = bp(nz[k:k + 2048 + 512], f[k] * .8, f[k] * 1.25)[:len(w[k:k + 2048])]
    x += lp(w, 1500) * .5 * (.6 + .4 * np.sin(2 * np.pi * .11 * tt))
    for _ in range(90): at(x, bp(noise(.006), 1000, 6000) * ad(int(.006 * SR), .0002, .0015), R.uniform(0, d), R.uniform(.03, .14))
    loop('room_burned', x, .05)
    x = lp(noise(14), 500) * (.5 + .5 * np.sin(2 * np.pi * .05 * t_(14)) ** 2) + lp(brown(14), 90) * .5; loop('lobby', x, .07)
    tt = t_(10); x = np.sin(2 * np.pi * 41 * tt) + np.sin(2 * np.pi * 43.3 * tt) + .4 * np.sin(2 * np.pi * 82.6 * tt) + lp(brown(10), 120) * .6; loop('drone', x, .12)

# ------------------------------------------------------------------ people
def breaths():
    def inhale(d, catch=1): n = int(d * SR); e = np.sin(np.linspace(0, np.pi, n)) ** 2; e = e * (np.abs(np.sin(np.linspace(0, np.pi * catch, n))) if catch > 1 else 1); return bp(noise(d), 900, 2800) * e * .55
    def exhale(d, shake=0.): n = int(d * SR); tt = t_(d); e = np.sin(np.linspace(0, np.pi, n) ** .8) ** 2 * (1 - shake * .5 * (1 + np.sin(2 * np.pi * 7.5 * tt + R.uniform(0, 6)))); return (bp(noise(d), 350, 1700) + lp(noise(d), 300) * .3) * e
    for i, (shake, catch, rate) in enumerate(((0, 1, 1), (.5, 1, 1.25), (.8, 3, 1.1), (.2, 1, .85))):
        d = 11; x = np.zeros(int(d * SR)); k = .2
        while k < d - 2.6: a = R.uniform(.9, 1.3) / rate; at(x, inhale(a, catch), k); k += a + .12; b = R.uniform(1.3, 1.9) / rate; at(x, exhale(b, shake), k, R.uniform(.8, 1)); k += b + R.uniform(.5, 1.1) / rate
        loop(f'breath{i}', x + lp(brown(d), 200) * .02, .05)
def steps():
    for surf, src in (('lino', 'footstep_concrete'), ('rubber', 'footstep_carpet'), ('ash', 'footstep_snow')):
        for i in range(5):
            x = kenney(f'impact-sounds/Audio/{src}_00{i}.ogg'); x = x[:int(.45 * SR)]
            if surf == 'ash': x = mix(x, bp(kenney(f'impact-sounds/Audio/footstep_grass_00{i}.ogg')[:len(x)], 800, 6000), .4)
            one(f'step_{surf}{i}', x, .85, 80, .0003)        # a step is all transient: no fade-in
    for i in range(5):
        d = .5; n = int(d * SR); x = lp(noise(d), 500) * ad(n, .003, .05) * 1.2 + bp(noise(d), 900, 4000) * ad(n, .008, .045) * .35
        for _ in range(R.integers(5, 10)):
            g = int(R.uniform(.015, .04) * SR); f0 = R.uniform(500, 1500); at(x, np.sin(2 * np.pi * np.cumsum(np.full(g, f0) * np.linspace(1, 1.8, g)) / SR) * ad(g, .001, .008), R.uniform(.02, .3), R.uniform(.1, .3))
        one(f'step_water{i}', x, .8, 80, .0005)
def creature():
    for i in range(2):
        d = 3.2; n = int(d * SR); tt = t_(d); f = (40 + 14 * i) * (1 + .15 * np.sin(2 * np.pi * .6 * tt)) * (1 + .05 * R.standard_normal(n).cumsum() / np.sqrt(n))
        p = (np.cumsum(f) / SR) % 1; glot = np.exp(-p * 9) - .11
        x = sum(reso(glot + noise(d) * .3, F, 6) * g for F, g in ((380, 1), (900, .6), (2200, .3))) * np.sin(np.pi * tt / d) ** .6
        x = np.tanh(x * 3) + bp(noise(d), 1500, 4500) * (glot > .5) * .3; one(f'growl{i}', x, .8)
    d = 1.3; x = np.zeros(int(d * SR)); k = .02
    while k < d - .05: at(x, bp(noise(.004), 1800, 5500) * ad(int(.004 * SR), .0002, .001), k, R.uniform(.4, 1)); at(x, lp(noise(.03), 800) * ad(int(.03 * SR), .001, .01), k, .2); k += R.uniform(.035, .13)
    one('clicks', x, .7)
    d = 1.4; n = int(d * SR); tt = t_(d); f = np.interp(tt, [0, .25, .8, d], [420, 1150, 900, 620]) * (1 + .04 * np.sin(2 * np.pi * 23 * tt))
    w = saw(f, n) + .6 * saw(f * 1.51, n); x = sum(bp(w, F * .85, F * 1.2) * g for F, g in ((1100, .7), (2600, 1), (3700, .6))) + bp(noise(d), 2000, 7000) * .3
    x = np.tanh(x * 2.5) * np.clip(tt / .03, 0, 1) * np.clip((d - tt) / .35, 0, 1); one('shriek', x, .82)
    d = 3.2; n = int(d * SR); tt = t_(d); e = ad(n, .006, 1.1)
    x = (np.sin(2 * np.pi * 55 * tt) + np.sin(2 * np.pi * 58.3 * tt)) * e * 1.2 + sum(saw(np.full(n, f), n) for f in (311, 329.6, 349.2, 370)) * lp(e, 30) * .12
    x = lp(x, 3000) + (np.sin(2 * np.pi * 1244.5 * tt) + np.sin(2 * np.pi * 1318.5 * tt)) * ad(n, .01, .6) * .15 + lp(noise(d), 100, 4) * env_exp(n, .3) * 2.5
    one('sting', np.tanh(x * 1.4), .85)

# ------------------------------------------------------------------ voices
LINES = {
    'walk': ['Wait. Please, wait for me.', "Hold the door. I'm coming.", "Is somebody in there? Please don't go.", "Please. I've been down here for hours."],
    'run': ['Hold it! Hold the door!', "Don't close it! Don't close it!"],
    'thanks': ['Thank you. Oh, thank you.'],
    'left': ['No. No, no, no. Open it! Please!'],
}
VOICES = {'Male_Adult_03': 'am_michael', 'Male_Adult_20': 'am_onyx', 'Male_Adult_07': 'am_adam', 'Male_Adult_12': 'am_eric', 'Male_Adult_14': 'bm_george',
          'Female_Adult_09': 'af_sarah', 'Female_Adult_01': 'af_bella', 'Medical_Female_01': 'bf_emma', 'Female_Adult_04': 'af_jessica'}
def lpc(x, order):
    r = np.correlate(x, x, 'full')[len(x) - 1:len(x) + order]; a = np.zeros(order + 1); a[0] = 1; e = r[0] + 1e-9
    for i in range(1, order + 1):
        k = -(r[i] + a[1:i] @ r[1:i][::-1]) / e; a[1:i + 1] = a[1:i + 1] + k * np.concatenate([a[1:i][::-1], [1]]); e *= 1 - k * k
    return a, max(e, 0)
def whisper(x, sr):
    """keep the shape of the mouth, lose the voice: each frame's vocal tract driven by breath noise instead of the vocal folds"""
    N, H = int(.03 * sr), int(.015 * sr); w = np.hanning(N); y = np.zeros(len(x) + N)
    for s in range(0, len(x) - N, H):
        f = x[s:s + N] * w; a, e = lpc(f, 20); g = np.sqrt(e / N); y[s:s + N] += signal.lfilter([1], a, R.standard_normal(N) * g) * w
    return hp(signal.resample(y, int(len(y) * SR / sr)), 380)
def voices():
    from kokoro_onnx import Kokoro
    k = Kokoro(os.path.join(ROOT, 'assets-src/kokoro/kokoro-v1.0.int8.onnx'), os.path.join(ROOT, 'assets-src/kokoro/voices-v1.0.bin'))
    for fi, (face, v) in enumerate(VOICES.items()):
        lang = 'en-gb' if v.startswith('b') else 'en-us'; m = MAN['voices'][face] = {}
        for kind, lines in LINES.items():
            pick = [lines[(fi + j) % len(lines)] for j in range(2)] if kind == 'walk' else [lines[fi % len(lines)]]
            m[kind] = []
            for j, text in enumerate(pick):
                a, sr = k.create(text, voice=v, speed={'run': 1.18, 'left': 1.12, 'walk': .92, 'thanks': .9}[kind], lang=lang)
                a = signal.resample(a, int(len(a) * SR / sr)); name = f'v_{face}_{kind}{j}'; one(name, np.concatenate([a, np.zeros(int(.1 * SR))]), .8, 56)
                MAN['sounds'][name]['text'] = text; m[kind].append(name)
    a, sr = k.create('Thank you for waiting.', voice='af_nicole', speed=.78, lang='en-us'); one('whisper', whisper(a, sr), .6, 56); MAN['sounds']['whisper']['text'] = 'Thank you for waiting.'

STEPS = [hum, buzz, crackle, groans, ding, lambda: door('door_open', True, 1.15), lambda: door('door_close', False, .95), press, clunk, pounds, thuds, breaker, rooms, breaths, steps, creature, voices]
if __name__ == '__main__':
    only = set(sys.argv[1:])
    old = os.path.join(OUT, 'sounds.json')
    if only and os.path.exists(old): MAN.update(json.load(open(old)))
    for f in STEPS:
        nm = getattr(f, '__name__', '')
        if only and nm not in only and nm != '<lambda>': continue
        if only and nm == '<lambda>' and 'door' not in only: continue
        f()
    json.dump(MAN, open(old, 'w'), indent=0)
    tot = sum(os.path.getsize(os.path.join(OUT, x)) for x in os.listdir(OUT) if x.endswith('.mp3'))
    print(len(MAN['sounds']), 'sounds', round(tot / 1e6, 2), 'MB')
