/**
 * Picks the render quality tier from how long frames actually take. Pure: fed frame intervals, it answers with the tier to use.
 * - Starts at a guess (phones lower), then only steps down: frame intervals are capped by the display, so they show when a frame is too
 *   slow but never how much room there is to spare.
 * - Means, not medians: a frame that takes 20 ms on a 60 Hz screen shows up as a mix of 16.7 and 33.3 ms intervals, and only the mean
 *   moves smoothly as the mix changes.
 * - After a step down it checks the step helped. If frames got no faster, rendering was not what held them back (a browser capping frame
 *   rate to save battery, or a busy CPU), so it puts the tier back and stops adjusting.
 * - A change waits for the caller to apply it (the game does that behind shut doors), and frames before then are not counted.
 */
export const TIERS = 4;
export class Governor {
  tier: number; private buf: number[] = []; private settled = false; private pending = false; private trial: { from: number; before: number } | null = null; private strikes = 0;
  /** @param target the frame time to hold, in ms (16.7 for 60 fps, 33.3 for 30) */
  constructor(start: number, readonly target: number, readonly window = 90) { this.tier = Math.max(0, Math.min(TIERS - 1, start)); }
  get adjusting() { return !this.settled; }
  /** the tier changed and the caller has not applied it yet */
  get waiting() { return this.pending; }
  /** stop adjusting: the player picked a tier */
  hold(tier: number) { this.tier = tier; this.settled = true; this.pending = false; this.trial = null; this.buf = []; }
  /** adjust again from the current tier (the player went back to Auto) */
  adapt() { this.settled = false; this.pending = false; this.trial = null; this.buf = []; this.strikes = 0; }
  /** the caller now renders at `tier`: count from here */
  applied() { this.pending = false; this.buf = []; }
  /** forget the frames so far: after a pause or a load the next ones are not typical */
  reset() { this.buf = []; }
  /** one frame interval in ms; returns the tier to use */
  frame(ms: number): number {
    if (this.settled || this.pending || !(ms > 0)) return this.tier;
    if (ms > 250) { this.buf = []; return this.tier; }   // a stall or a background tab, not the steady cost
    this.buf.push(ms); if (this.buf.length < this.window) return this.tier;
    const m = mean(this.buf); this.buf = [];
    if (this.trial) {
      const { from, before } = this.trial; this.trial = null;
      if (m > before * .92) { this.tier = from; this.settled = true; this.pending = true; return this.tier; }   // no faster for it: put it back, stop
    }
    if (m > this.target * 1.12) { if (++this.strikes >= 2 && this.tier > 0) { this.strikes = 0; this.trial = { from: this.tier, before: m }; this.tier--; this.pending = true; } }
    else this.strikes = 0;
    return this.tier;
  }
}
export const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
