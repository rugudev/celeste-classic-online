/** Small DOM factories shared by the UI overlays. Our own code (MIT). */

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(
  className: string,
  text: string | undefined,
  onClick: () => void,
): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

/** Hands the person `text` as a JSON file in their downloads. */
export function downloadJson(text: string, name: string): void {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

/** Pointer clicks release gameplay keys. Keyboard activation keeps focus. */
export function releaseOnClick(...buttons: HTMLButtonElement[]): void {
  for (const button of buttons)
    button.addEventListener('click', (e) => {
      if (e.detail > 0) button.blur();
    });
}
