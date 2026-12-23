/** Placing the settings' floating cards. Our own code (MIT). */

/**
 * Puts `popover` beside the panel holding `owner`, level with `anchor`. With no
 * room on either side, it goes below the anchor, or else above it.
 */
export function placePopover(popover: HTMLElement, anchor: HTMLElement, owner: HTMLElement): void {
  const pad = 12;
  const gap = 12;
  const popW = popover.offsetWidth || 304;
  const popH = popover.offsetHeight || 200;
  const anchorRect = anchor.getBoundingClientRect();
  const panelRect = (anchor.closest('.game-console, .screen') ?? owner).getBoundingClientRect();

  let left = panelRect.right + gap;
  let top = anchorRect.top + anchorRect.height / 2 - popH / 2;

  if (left + popW > window.innerWidth - pad) {
    const flippedLeft = panelRect.left - gap - popW;
    if (flippedLeft >= pad) {
      left = flippedLeft;
    } else {
      // Narrow viewport: place centered above or below the row.
      left = Math.max(pad, Math.min(window.innerWidth - popW - pad, panelRect.left));
      top =
        anchorRect.bottom + gap + popH <= window.innerHeight - pad
          ? anchorRect.bottom + gap
          : anchorRect.top - gap - popH;
    }
  }

  top = Math.max(pad, Math.min(window.innerHeight - popH - pad, top));
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}
