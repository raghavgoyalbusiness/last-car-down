/** captions for sound cues: a few lines at the bottom of the screen, each fading after long enough to read it */
export function captions(el: HTMLElement) {
  return (text: string) => {
    const d = document.createElement('div'); d.textContent = text; el.appendChild(d); while (el.children.length > 3) el.firstElementChild!.remove();
    const life = 2200 + text.length * 45; setTimeout(() => d.classList.add('gone'), life); setTimeout(() => d.remove(), life + 700);
  };
}
