import { describe, expect, it } from 'vitest';
import { Governor } from './quality';

const feed = (g: Governor, ms: number | number[], n: number) => { for (let i = 0; i < n; i++) g.frame(Array.isArray(ms) ? ms[i % ms.length]! : ms); };
const MS60 = 1000 / 60, W = 90;

describe('quality governor', () => {
  it('leaves a device that keeps up alone', () => {
    const g = new Governor(3, MS60, W); feed(g, MS60, W * 20); expect(g.tier).toBe(3); expect(g.waiting).toBe(false);
  });
  it('steps down after two slow windows, and waits for the caller before counting again', () => {
    const g = new Governor(3, MS60, W); feed(g, [MS60, 2 * MS60], W); expect(g.tier).toBe(3);   // one bad window is not enough
    feed(g, [MS60, 2 * MS60], W); expect(g.tier).toBe(2); expect(g.waiting).toBe(true);
    feed(g, 2 * MS60, W * 5); expect(g.tier).toBe(2);   // ignored until applied
  });
  it('keeps stepping down while each step helps', () => {
    const g = new Governor(3, MS60, W); feed(g, 2 * MS60, W * 2); g.applied(); expect(g.tier).toBe(2);
    feed(g, [MS60, 2 * MS60], W); expect(g.tier).toBe(2);   // better than before: the trial passes
    feed(g, [MS60, 2 * MS60], W); expect(g.tier).toBe(1); g.applied();
    feed(g, MS60, W * 4); expect(g.tier).toBe(1); expect(g.adjusting).toBe(true);
  });
  it('puts the tier back and stops when a step makes no difference (a browser capping frame rate)', () => {
    const g = new Governor(3, MS60, W); feed(g, 2 * MS60, W * 2); expect(g.tier).toBe(2); g.applied();
    feed(g, 2 * MS60, W); expect(g.tier).toBe(3); expect(g.adjusting).toBe(false); expect(g.waiting).toBe(true);
    g.applied(); feed(g, 3 * MS60, W * 10); expect(g.tier).toBe(3);
  });
  it('ignores stalls and pauses rather than reading them as the steady cost', () => {
    const g = new Governor(3, MS60, W); for (let i = 0; i < W * 6; i++) g.frame(i % 40 === 0 ? 900 : MS60); expect(g.tier).toBe(3);
  });
  it('never goes below the lowest tier, and holds a tier the player picks', () => {
    const g = new Governor(0, MS60, W); feed(g, 3 * MS60, W * 6); expect(g.tier).toBe(0);
    const h = new Governor(3, MS60, W); h.hold(1); feed(h, 3 * MS60, W * 6); expect(h.tier).toBe(1);
    h.adapt(); feed(h, 3 * MS60, W * 2); expect(h.tier).toBe(0);
  });
  it('holds 30 fps on a phone without chasing 60', () => {
    const g = new Governor(1, 1000 / 30, W); feed(g, [MS60, 2 * MS60], W * 10); expect(g.tier).toBe(1);
  });
});
