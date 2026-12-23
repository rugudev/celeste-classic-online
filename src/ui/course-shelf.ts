/**
 * The courses as cartridges on the wide landing page, in a deck across the
 * screen's bottom edge, overlapping. The mouse lifts one out of the deck and
 * its neighbours step aside; a click plugs it in, half into a slot at the
 * edge's left end, and its place in the deck is left empty, drawn dotted.
 * Tags hanging from the edge's right end filter the deck by category.
 * Our own code (MIT).
 */

import { roomCount, type CourseCard } from './course-grid.ts';
import { button, el } from './dom.ts';
import { blocksIcon, flagIcon } from './icons.ts';

/** How long a cartridge takes to change places in the deck, in ms. */
const MOVE_MS = 380;
/**
 * How long each step of a swap takes, in ms: the one in the slot comes out and
 * waits beside it, the new one goes from the deck into the slot, and then the
 * old one goes back to its place. One at a time, so they never cross.
 */
const UNPLUG_MS = 280;
const PLUG_MS = 540;
const RETURN_MS = 460;
/** Past this many courses the deck ends in a way to the course page. */
const BROWSE_FROM = 13;

type ShelfTag = 'all' | 'builtin' | 'mine';
const TAGS: readonly [ShelfTag, string][] = [
  ['all', 'ALL'],
  ['builtin', 'BUILT-IN'],
  ['mine', 'YOURS'],
];

export class CourseShelf {
  readonly root = el('div', 'course-shelf');
  private readonly deck = el('div', 'shelf-deck');
  /** The opening in the screen's edge the chosen cartridge is plugged into. */
  private readonly slot = el('div', 'shelf-slot');
  /** Where the chosen cartridge was in the deck, kept so the rest stay put. */
  private readonly gap = el('span', 'shelf-gap');
  /**
   * The categories, as tags hanging from the screen's bottom edge at its right
   * end: apart from the deck, so they stay put as it parts or changes size.
   */
  private readonly tags = el('div', 'shelf-tags');
  private readonly all = button('shelf-all', undefined, () => this.onBrowse());
  /**
   * The way to the course editor: a big blank cartridge standing on the floor,
   * leaning on the screen's right side, under the mountain gauge.
   */
  private readonly maker = el('a', 'shelf-maker');
  /** One cartridge per course, kept from one render to the next so it can be moved. */
  private readonly carts = new Map<string, HTMLButtonElement>();
  private courses: readonly CourseCard[] = [];
  private chosen = '';
  private tag: ShelfTag = 'all';
  /** Cartridges on their way between the deck and the slot, drawn as copies. */
  private flights: { cart: HTMLElement; copy: HTMLElement; run: Animation }[] = [];

  /**
   * `onPick` is called for a cartridge other than the chosen one; `onBrowse`
   * opens the course page, with its tabs, search and the editor.
   */
  constructor(
    private readonly onPick: (id: string) => void,
    private readonly onBrowse: () => void,
  ) {
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', 'Courses');
    this.gap.setAttribute('aria-hidden', 'true');
    this.tags.setAttribute('role', 'group');
    this.tags.setAttribute('aria-label', 'Show');
    this.all.append(el('span', 'shelf-all-icon'), el('span', 'shelf-all-text', 'ALL COURSES'));
    this.all.firstElementChild?.append(blocksIcon(2));
    this.all.title = 'Every course, and the course editor';
    this.root.addEventListener('keydown', (e) => this.moveInDeck(e));
    this.maker.href = './editor.html';
    // Its own tab, so the game (and any room it is in) stays open beside it.
    this.maker.target = '_blank';
    this.maker.rel = 'noopener';
    this.maker.title = 'Make or change a course, in a new tab';
    const label = el('span', 'shelf-maker-label');
    label.append(blocksIcon(3), el('span', 'shelf-maker-text', 'COURSE EDITOR'));
    const body = el('span', 'shelf-maker-body');
    body.append(label, el('span', 'shelf-maker-grip'));
    this.maker.append(body);
    this.root.append(this.slot, this.deck, this.tags, this.maker);
  }

  /** The courses on the shelf, and which is plugged in. */
  setCourses(courses: readonly CourseCard[], selected: string): void {
    this.courses = courses;
    for (const [id, cart] of this.carts) {
      if (!courses.some((c) => c.id === id)) {
        cart.remove();
        this.carts.delete(id);
      }
    }
    // Rebuilt every time: a course's picture or size may have changed.
    for (const course of courses) {
      const old = this.carts.get(course.id);
      const cart = this.cartridge(course);
      if (old) old.replaceWith(cart);
      this.carts.set(course.id, cart);
    }
    this.chosen = courses.some((c) => c.id === selected) ? selected : '';
    // Only once there are courses of your own is there anything to tell apart.
    if (!courses.some((c) => c.mine)) this.tag = 'all';
    this.place(false);
  }

  /** Plugs another course in, without calling `onPick`. */
  select(id: string): void {
    if (id === this.chosen || !this.carts.has(id)) return;
    this.chosen = id;
    this.place(true);
  }

  private pick(id: string): void {
    if (id === this.chosen) return;
    this.select(id);
    this.onPick(id);
  }

  private show(tag: ShelfTag): void {
    if (tag === this.tag) return;
    this.tag = tag;
    this.place(true);
  }

  private shown(course: CourseCard): boolean {
    return this.tag === 'all' || course.mine === (this.tag === 'mine');
  }

  private cartridge(course: CourseCard): HTMLButtonElement {
    // The button stays put and the cartridge drawn in it moves, so the mouse
    // keeps its hold however far the cartridge lifts.
    const cart = button('shelf-cart', undefined, () => this.pick(course.id));
    cart.dataset.id = course.id;
    const rooms = roomCount(course.rooms);
    cart.title = `${course.title} · ${rooms}`;
    cart.setAttribute(
      'aria-label',
      `${course.title}, ${rooms}${course.raced ? ', race recorded' : ''}`,
    );
    const body = el('span', 'shelf-cart-body');
    const label = el('span', 'shelf-cart-label');
    if (course.picture) {
      const art = el('img', 'shelf-cart-art');
      art.src = course.picture;
      art.alt = '';
      label.append(art);
    }
    const size = el('span', 'shelf-cart-rooms');
    size.append(flagIcon(1), String(course.rooms));
    label.append(size);
    body.append(label, el('span', 'shelf-cart-name', course.title), el('span', 'shelf-cart-grip'));
    cart.append(body);
    return cart;
  }

  /** The tags with their counts, only once there are courses of your own. */
  private fillTags(): void {
    const mine = this.courses.filter((c) => c.mine).length;
    if (mine === 0) {
      this.tags.replaceChildren();
      return;
    }
    const counts: Record<ShelfTag, number> = {
      all: this.courses.length,
      builtin: this.courses.length - mine,
      mine,
    };
    this.tags.replaceChildren(
      ...TAGS.map(([tag, label]) => {
        const b = button('shelf-tag', undefined, () => this.show(tag));
        b.setAttribute('aria-pressed', String(tag === this.tag));
        b.append(label, el('span', 'shelf-tag-count', String(counts[tag])));
        return b;
      }),
    );
  }

  /**
   * Plugs the chosen cartridge into the slot and deals the category's others
   * into the deck, in the courses' order, the chosen one's place left empty.
   * Animated, each cartridge from where it was (FLIP), unless asked not to or
   * the player prefers less motion.
   */
  private place(animate: boolean): void {
    this.land();
    const motion =
      animate &&
      this.root.isConnected &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Where each cartridge was drawn, lifted or not.
    const before = new Map<HTMLElement, DOMRect>();
    if (motion) {
      for (const cart of this.carts.values()) {
        if (cart.isConnected) before.set(cart, drawn(cart).getBoundingClientRect());
      }
    }
    const wasInSlot = this.slot.firstElementChild;
    // The one lifted out of the deck under the mouse, in front of the rest.
    const lifted = [...this.carts.values()].find((c) => c.matches(':hover, :focus-visible'));

    const inSlot = this.carts.get(this.chosen);
    this.slot.replaceChildren(...(inSlot ? [inSlot] : []));
    const dealt = this.courses.flatMap((c) => {
      const cart = this.carts.get(c.id);
      if (!cart || !this.shown(c)) return [];
      return [cart === inSlot ? this.gap : cart];
    });
    const inDeck = dealt.filter((e): e is HTMLButtonElement => e !== this.gap);
    this.fillTags();
    const browse = this.courses.length >= BROWSE_FROM ? [this.all] : [];
    this.deck.replaceChildren(...dealt, ...browse);
    // Two levels apart, so one on the move can go between neighbours (see fly).
    [...dealt, ...browse].forEach((e, i) => e.style.setProperty('--z', String(2 * i + 2)));
    inSlot?.style.removeProperty('--z');
    // How far each cartridge overlaps the last is worked out in CSS, from this.
    this.deck.style.setProperty('--gaps', String(Math.max(1, dealt.length + browse.length - 1)));
    for (const [id, cart] of this.carts) {
      cart.setAttribute('aria-pressed', String(id === this.chosen));
      cart.tabIndex = id === this.chosen ? -1 : 0;
    }

    if (!motion) return;
    const ease = 'cubic-bezier(.2, .8, .2, 1)';
    const trips: { cart: HTMLButtonElement; from: DOMRect }[] = [];
    for (const cart of [...(inSlot ? [inSlot] : []), ...inDeck]) {
      const from = before.get(cart);
      if (!from) {
        // Back in the deck from another category: it fades in where it lands.
        cart.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOVE_MS, easing: ease });
        continue;
      }
      if (cart === inSlot || cart === wasInSlot) {
        if (cart !== wasInSlot || cart !== inSlot) trips.push({ cart, from });
        continue;
      }
      const to = cart.getBoundingClientRect();
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      cart.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
        { duration: MOVE_MS, easing: ease },
      );
    }
    this.swap(trips, wasInSlot, lifted);
  }

  /**
   * Moves the cartridges between the deck and the slot one at a time: the one
   * in the slot comes down out of it and waits to its left, past the screen's
   * edge; the new one goes down out of the deck, along under the screen and up
   * into the slot; then the old one goes along under the screen and up into
   * its place. Each is kept at one level for its whole trip, between the ones
   * before and after its place in the deck, or in front of all if it was
   * lifted, so none is ever drawn over one it should be behind.
   */
  private swap(
    trips: readonly { cart: HTMLButtonElement; from: DOMRect }[],
    wasInSlot: Element | null,
    lifted: HTMLButtonElement | undefined,
  ): void {
    const slot = this.slot.getBoundingClientRect();
    const under = slot.top + 4;
    const out = trips.find((t) => t.cart === wasInSlot);
    const into = trips.find((t) => t.cart !== wasInSlot);
    const level = (cart: HTMLButtonElement, place: HTMLElement): number =>
      cart === lifted ? 1000 : Number(place.style.getPropertyValue('--z')) + 1;
    const plugAt = out ? UNPLUG_MS : 0;
    if (into) {
      const { cart, from } = into;
      const to = drawn(cart).getBoundingClientRect();
      const t = plugAt;
      this.fly(cart, from, slot.top, level(cart, this.gap), [
        { left: from.left, top: from.top, at: 0 },
        { left: from.left, top: from.top, at: t },
        { left: from.left, top: under, at: t + PLUG_MS * 0.28 },
        { left: to.left, top: under, at: t + PLUG_MS * 0.72 },
        { left: to.left, top: to.top, at: t + PLUG_MS, inSlot: true },
      ]);
    }
    if (out) {
      const { cart, from } = out;
      const to = drawn(cart).getBoundingClientRect();
      const park = slot.left - from.width - 12;
      const back = plugAt + (into ? PLUG_MS : 0);
      this.fly(cart, from, slot.top, level(cart, cart), [
        { left: from.left, top: from.top, at: 0, inSlot: true },
        { left: from.left, top: under, at: UNPLUG_MS * 0.5 },
        { left: park, top: under, at: UNPLUG_MS },
        { left: park, top: under, at: back },
        { left: to.left, top: under, at: back + RETURN_MS * 0.65 },
        { left: to.left, top: to.top, at: back + RETURN_MS },
      ]);
    }
  }

  /**
   * Takes a cartridge through `stops`, the first where it was drawn and each
   * with the time to be there, in ms. What is above the screen's edge while it
   * is in the slot is in the screen, so a copy makes the trip, cut off at the
   * edge at stops in the slot, and the cartridge shows again when it gets
   * there. Until then its place in the deck is drawn empty, as the gap is.
   */
  private fly(
    cart: HTMLButtonElement,
    from: DOMRect,
    edge: number,
    level: number,
    stops: readonly { left: number; top: number; at: number; inSlot?: boolean }[],
  ): void {
    const copy = cart.cloneNode(true) as HTMLElement;
    copy.classList.add('shelf-flying');
    copy.setAttribute('aria-hidden', 'true');
    copy.tabIndex = -1;
    Object.assign(copy.style, {
      left: `${from.left}px`,
      top: `${from.top}px`,
      width: `${from.width}px`,
      zIndex: String(level),
    });
    this.root.append(copy);
    if (stops[0]?.inSlot) cart.classList.add('shelf-awaited');
    else cart.style.visibility = 'hidden';

    const duration = stops[stops.length - 1]?.at ?? 0;
    const run = copy.animate(
      stops.map((stop) => ({
        offset: duration > 0 ? stop.at / duration : 0,
        transform: `translate(${stop.left - from.left}px, ${stop.top - from.top}px)`,
        // Nothing above the edge shows while the cartridge is in the slot.
        clipPath: `inset(${stop.inSlot ? Math.max(0, edge - stop.top) : 0}px -8px -8px -8px)`,
        easing: 'ease-in-out',
      })),
      { duration },
    );
    const flight = { cart, copy, run };
    this.flights.push(flight);
    run.onfinish = () => this.land(flight);
  }

  /** Ends the flights, or one: the copy goes and the cartridge shows where it is. */
  private land(only?: (typeof this.flights)[number]): void {
    for (const flight of only ? [only] : this.flights) {
      flight.run.onfinish = null;
      flight.run.cancel();
      flight.copy.remove();
      flight.cart.style.visibility = '';
      flight.cart.classList.remove('shelf-awaited');
    }
    this.flights = only ? this.flights.filter((f) => f !== only) : [];
  }

  /** Left and right move between the deck's cartridges and on to the tags. */
  private moveInDeck(e: KeyboardEvent): void {
    const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (by === 0) return;
    const all = [...this.root.querySelectorAll<HTMLButtonElement>('button')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 ? undefined : all[at + by];
    if (next) {
      next.focus();
      e.preventDefault();
    }
  }
}

/** The cartridge as drawn in its button, lifted on hover. */
function drawn(cart: HTMLElement): HTMLElement {
  return cart.querySelector<HTMLElement>('.shelf-cart-body') ?? cart;
}
