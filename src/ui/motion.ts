/**
 * Whether the page's animations play. The one place that decides: the code asks
 * `motion`, and the CSS looks for the `still` class it puts on the root element.
 *
 * It follows the system's "reduce motion" until the player chooses in the
 * settings; from then on their choice wins. Our own code (MIT).
 */

/** On the root element while animations are off. */
const STILL = 'still';

export class Motion {
  /** What the player chose, or null to follow the system. */
  private choice: boolean | null = null;
  private readonly listeners: (() => void)[] = [];

  /** `reduced` is the system's preference; `root` is the element to mark. */
  constructor(
    private readonly reduced: Pick<MediaQueryList, 'matches' | 'addEventListener'> | null,
    private readonly root: { readonly classList: Pick<DOMTokenList, 'toggle'> } | null,
  ) {
    reduced?.addEventListener('change', () => this.apply());
    this.apply();
  }

  /** Whether animations play. */
  get on(): boolean {
    return this.choice ?? !this.systemStill;
  }

  /** Whether they are off only because the system asks for it. */
  get offBySystem(): boolean {
    return this.choice === null && this.systemStill;
  }

  /** Takes the player's choice, or null to follow the system. */
  choose(choice: boolean | null): void {
    this.choice = choice;
    this.apply();
  }

  /** Calls `listener` whenever the player's choice or the system's preference is set. */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private get systemStill(): boolean {
    return this.reduced?.matches ?? false;
  }

  private apply(): void {
    this.root?.classList.toggle(STILL, !this.on);
    for (const listener of this.listeners) listener();
  }
}

/** The page's own. Each page gives it the saved choice before it builds anything. */
export const motion =
  typeof window === 'undefined'
    ? new Motion(null, null) // the tests, without a page
    : new Motion(window.matchMedia('(prefers-reduced-motion: reduce)'), document.documentElement);
