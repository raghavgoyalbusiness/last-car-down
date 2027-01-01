/** the result as a picture to share: 1200 x 630 (the size link previews use), the run's last moment behind the numbers */
export interface CardData { title: string; line: string; saved: number; left: number; fastest: number; car: string; shot: HTMLCanvasElement | null }

const MONO = 'Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", ui-monospace, monospace', AMBER = '#e2a64a', INK = '#d9d2c0', DIM = '#8d8576';

export function drawCard(d: CardData): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = 1200; c.height = 630; const x = c.getContext('2d')!;
  x.fillStyle = '#070605'; x.fillRect(0, 0, 1200, 630);
  if (d.shot) {   // the frame's centre (where the face or the lobby doors are) goes in the right third, clear of the words; lifted, since the game is dark
    const s = 630 / d.shot.height, w = d.shot.width * s, x0 = 840 - w / 2; x.filter = 'brightness(1.55) contrast(1.08)'; x.drawImage(d.shot, x0, 0, w, 630); x.filter = 'none';
    if (x0 > 0) { const f = x.createLinearGradient(x0, 0, x0 + 240, 0); f.addColorStop(0, '#070605'); f.addColorStop(1, 'rgba(7,6,5,0)'); x.fillStyle = f; x.fillRect(x0 - 1, 0, 241, 630); }
  }
  const g = x.createLinearGradient(0, 0, 1200, 0); g.addColorStop(0, 'rgba(0,0,0,.92)'); g.addColorStop(.5, 'rgba(0,0,0,.72)'); g.addColorStop(1, 'rgba(0,0,0,.12)'); x.fillStyle = g; x.fillRect(0, 0, 1200, 630);
  const v = x.createLinearGradient(0, 400, 0, 630); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.7)'); x.fillStyle = v; x.fillRect(0, 400, 1200, 230);
  const text = (s: string, px: number, weight: number, colour: string, X: number, Y: number, track = 0) => { x.font = `${weight} ${px}px ${MONO}`; x.fillStyle = colour; if ('letterSpacing' in x) (x as { letterSpacing: string }).letterSpacing = `${track}px`; x.fillText(s, X, Y); };
  text('LAST CAR DOWN', 20, 600, AMBER, 64, 84, 6); x.fillStyle = AMBER; x.fillRect(64, 100, 56, 3);
  let y = 178; for (const l of wrap(x, d.title, `600 50px ${MONO}`, 700, 4)) { text(l, 50, 600, AMBER, 64, y, 4); y += 60; }
  y += 8; for (const l of wrap(x, d.line, `400 24px ${MONO}`, 680, 1)) { text(l, 24, 400, INK, 64, y, 1); y += 34; }
  const stats: [string, string][] = [['SAVED', `${d.saved}/12`], ['LEFT BEHIND', String(d.left)], ['FASTEST CLOSE', Number.isFinite(d.fastest) ? `${d.fastest.toFixed(2)} s` : '—']];
  stats.forEach(([k, val], i) => { const X = 64 + i * 230; text(k, 15, 600, DIM, X, 500, 3); text(val, 40, 600, AMBER, X, 548, 1); });
  text(d.car, 17, 600, DIM, 64, 596, 3);
  return c;
}

function wrap(x: CanvasRenderingContext2D, s: string, font: string, max: number, track: number) {
  x.font = font; const out: string[] = []; let line = '';
  const width = (t: string) => x.measureText(t).width + track * t.length;
  for (const w of s.split(' ')) { const t = line ? `${line} ${w}` : w; if (width(t) > max && line) { out.push(line); line = w; } else line = t; }
  if (line) out.push(line); return out;
}

/** the share sheet where the browser has one (with the picture if it takes files), else nothing: the caller falls back to saving */
export async function share(card: HTMLCanvasElement, text: string, url: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!navigator.share) return 'unsupported';
  const blob = await new Promise<Blob | null>((r) => card.toBlob(r, 'image/png')), file = blob && new File([blob], 'last-car-down.png', { type: 'image/png' });
  const data: ShareData = file && navigator.canShare?.({ files: [file] }) ? { files: [file], text, url } : { text, url };
  try { await navigator.share(data); return 'shared'; } catch (e) { return (e as Error).name === 'AbortError' ? 'cancelled' : 'unsupported'; }
}

export function save(card: HTMLCanvasElement, name: string) {
  card.toBlob((b) => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, 'image/png');
}
