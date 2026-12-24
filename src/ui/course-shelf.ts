/**
 * The courses as cartridges on the wide landing page, in a row along the
 * screen's bottom edge, half over it and half below, over a console rail. The
 * chosen one is in the middle, plugged into the rail and lit, with < and >
 * either side, and the courses before and after it stacked beyond them, each
 * behind the one nearer it and leaning out, loose; each step slides the row
 * one place. Each has its title over its first room and who made it in a band
 * under it, green for built-in courses and orange for custom ones, as their tags
 * are. Only the few in view are in the page. Tags hanging
 * from the edge's left end filter what the row goes through. Our own code (MIT).
 */

import {
  authorText,
  courseFilters,
  courseFrame,
  describeCourse,
  editorLink,
  bestsText,
  finishedMark,
  inFilter,
  showAuthor,
  showBests,
  type CourseCard,
  type CourseFilter,
} from './course-card.ts';
import { button, el } from './dom.ts';
import { blocksIcon, flagIcon } from './icons.ts';
import { motion } from './motion.ts';

/** Past this many courses the shelf has a way to the course page. */
const BROWSE_FROM = 13;
/** A cartridge's width, and the < and > buttons', with the room between (px; as in the CSS). */
const CART_W = 90;
const STEP_W = 28;
const SPACE = 4;
/**
 * From the middle of one stacked beside the chosen one to the next, behind it:
 * at most, and at least, as the stacks squeeze to fit more in.
 */
const PEEK = 18;
const LEAST_PEEK = 6;
/** The room between two tags (px; as in the CSS). */
const TAG_GAP = 3;
/** How many there can be in view either side of the chosen one. */
const MOST_BESIDE = 4;
/** Between a long name going round and its copy following it (px; as in the CSS). */
const NAME_GAP = 24;
/** How much of each turn a long name rests at its start (as in the CSS's keyframes). */
const NAME_REST = 0.15;

/** A custom course's label's tilt (degrees): a little askew, the same each time for a course. */
function tiltOf(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return [-2, -1, 1, 2][Math.abs(hash) % 4] ?? 0;
}

/** `text` for a line that goes round if it is too long: a second copy follows the first, a gap behind. */
function turningText(text: string): HTMLSpanElement {
  const node = el('span', 'shelf-cart-text', text);
  const copy = el('span', 'shelf-cart-copy', text);
  copy.setAttribute('aria-hidden', 'true');
  node.append(copy);
  return node;
}

/** Which way along the row a key goes: -1, 1, or 0 for neither. */
function arrowStep(e: KeyboardEvent): number {
  return e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
}

export class CourseShelf {
  readonly root = el('div', 'course-shelf');
  /** The cartridges in view, and one more out of view each side to slide in. */
  private readonly row = el('div', 'shelf-row');
  private readonly prev = button('shelf-step', '<', () => this.step(-1));
  private readonly next = button('shelf-step', '>', () => this.step(1));
  /** The console rail under the row, with a light under the chosen one. */
  private readonly rail = el('span', 'shelf-rail');
  private readonly light = el('span', 'shelf-rail-light');
  /** Your best times on the chosen one, over it: the way to its records. */
  private readonly bests = button('shelf-bests', undefined, () => this.onRecords(this.chosen));
  /**
   * The categories, as tags hanging from the screen's bottom edge at its left
   * end, the last below the others on a longer string that comes down between
   * them: apart from the row, so they stay put as it moves.
   */
  private readonly tags = el('div', 'shelf-tags');
  private readonly all = button('shelf-all', undefined, () => this.onBrowse());
  /** The way to the course editor: a sign on two ropes from the edge's right end. */
  private readonly maker = editorLink('shelf-maker');
  /** The cartridges made so far, made as they come into view. */
  private readonly carts = new Map<string, HTMLButtonElement>();
  private courses: readonly CourseCard[] = [];
  private chosen = '';
  private tag: CourseFilter = 'all';

  /**
   * `onPick` is called when the player chooses another course; `onBrowse`
   * opens the course page, with its tabs, search and the editor. `onRecords`
   * opens your records on a course.
   */
  constructor(
    private readonly onPick: (id: string) => void,
    private readonly onBrowse: () => void,
    private readonly onRecords: (id: string) => void,
  ) {
    this.root.setAttribute('role', 'group');
    this.root.setAttribute('aria-label', 'Courses');
    this.prev.setAttribute('aria-label', 'Previous course');
    this.next.setAttribute('aria-label', 'Next course');
    this.tags.setAttribute('role', 'group');
    this.tags.setAttribute('aria-label', 'Show');
    this.all.append(el('span', 'shelf-all-icon'), el('span', 'shelf-all-text', 'ALL COURSES'));
    this.all.firstElementChild?.append(blocksIcon(2));
    this.all.title = 'Every course, and the course editor';
    this.root.addEventListener('keydown', (e) => {
      const by = arrowStep(e);
      if (by === 0) return;
      e.preventDefault();
      this.step(by);
    });
    this.maker.title = 'Make or change a course, in a new tab';
    const board = el('span', 'shelf-maker-board');
    board.append(blocksIcon(2), el('span', 'shelf-maker-text', 'COURSE EDITOR'));
    this.maker.append(board);
    this.rail.append(this.light);
    this.root.append(
      this.row,
      this.rail,
      this.bests,
      this.prev,
      this.next,
      this.tags,
      this.all,
      this.maker,
    );
    // How many fit beside the chosen one depends on the screen's width.
    new ResizeObserver(() => this.place(false)).observe(this.root);
  }

  /** The courses on the shelf, and which is chosen. */
  setCourses(courses: readonly CourseCard[], selected: string): void {
    this.courses = courses;
    // Made again as they come into view: a course's picture or size may have changed.
    for (const cart of this.carts.values()) cart.remove();
    this.carts.clear();
    this.chosen = courses.some((c) => c.id === selected) ? selected : (courses[0]?.id ?? '');
    // With no custom courses, CUSTOM cannot be the one in use.
    if (!courses.some((c) => c.custom) && this.tag === 'custom') this.tag = 'all';
    this.place(false);
  }

  /** Chooses another course, without calling `onPick`. */
  select(id: string): void {
    const course = this.courses.find((c) => c.id === id);
    if (!course || id === this.chosen) return;
    this.chosen = id;
    if (!inFilter(course, this.tag)) this.tag = 'all';
    this.place(true);
  }

  private pick(id: string): void {
    if (id === this.chosen) return;
    this.chosen = id;
    this.place(true);
    this.onPick(id);
  }

  /**
   * The arrow keys anywhere on the page while the shelf is showing; true if it
   * took the key. Not those pressed in the shelf, which it has already had.
   */
  arrowKey(e: KeyboardEvent): boolean {
    const by = arrowStep(e);
    if (by === 0 || this.root.inert || !this.root.checkVisibility()) return false;
    if (e.target instanceof Node && this.root.contains(e.target)) return false;
    e.preventDefault();
    this.step(by);
    return true;
  }

  /** Moves along the row: the one before or after the chosen one goes in. */
  private step(by: number): void {
    const list = this.list();
    const at = list.findIndex((c) => c.id === this.chosen);
    const to = list[at + by];
    if (to) this.pick(to.id);
  }

  private show(tag: CourseFilter): void {
    if (tag === this.tag) return;
    this.tag = tag;
    const list = this.list();
    // The middle always holds one of the courses shown: the first, if the chosen one is not.
    const first = list[0];
    if (first && !list.some((c) => c.id === this.chosen)) this.pick(first.id);
    else this.place(true);
  }

  /** The chosen course's best times. Nothing to open, or see, without any. */
  private fillBests(course: CourseCard | undefined): void {
    showBests(this.bests, course);
    const any = this.bests.childElementCount > 0;
    this.bests.hidden = !any;
    if (!course || !any) return;
    this.bests.append(el('span', '', '>'));
    this.bests.title = `Your records on ${course.title}`;
    this.bests.setAttribute('aria-label', `${this.bests.title}: ${bestsText(course)}`);
  }

  private list(): CourseCard[] {
    return this.courses.filter((c) => inFilter(c, this.tag));
  }

  private cartFor(course: CourseCard): HTMLButtonElement {
    let cart = this.carts.get(course.id);
    if (!cart) {
      cart = this.cartridge(course);
      cart.tabIndex = -1;
      this.carts.set(course.id, cart);
    }
    return cart;
  }

  private cartridge(course: CourseCard): HTMLButtonElement {
    // The button stays put and the cartridge drawn in it lifts, so the mouse
    // keeps its hold.
    const cart = button('shelf-cart', undefined, () => this.pick(course.id));
    describeCourse(cart, course);
    const body = el('span', 'shelf-cart-body');
    const picture = courseFrame(course, 'shelf-cart-pic', 'shelf-cart-art');
    const size = el('span', 'shelf-cart-rooms');
    size.append(flagIcon(1), String(course.rooms));
    picture.append(size);
    picture.append(finishedMark(course.progress) ?? '');
    const name = el('span', 'shelf-cart-name shelf-cart-line');
    name.append(turningText(course.title));
    const author = el('span', 'shelf-cart-author shelf-cart-line');
    showAuthor(author, course, turningText(authorText(course)));
    const label = el('span', 'shelf-cart-label');
    if (course.custom) {
      // Custom: a paper label stuck on by hand, a little askew.
      label.classList.add('shelf-cart-stuck');
      label.style.setProperty('--tilt', `${tiltOf(course.id)}deg`);
    }
    label.append(name, picture, author);
    body.append(el('span', 'shelf-cart-grip'), label);
    cart.append(body);
    return cart;
  }

  /** The title and the author, each fitted to the cartridge. */
  private fitLines(cart: HTMLButtonElement): void {
    for (const line of cart.querySelectorAll<HTMLElement>('.shelf-cart-line')) this.fitLine(line);
  }

  /**
   * A name too long for its cartridge ends in "..." and, on the chosen one and
   * the one under the mouse, goes round instead: it moves along one way, its
   * copy following it in from the other side (in the CSS). Measured once, as it
   * comes into the page.
   */
  private fitLine(name: HTMLElement): void {
    if (name.dataset.fitted) return;
    // Not laid out yet (the shelf is hidden): measured when it next is.
    if (name.clientWidth === 0) return;
    name.dataset.fitted = '1';
    // The box's own overflow: its text is inline, which has no width to read.
    const over = name.scrollWidth - name.clientWidth;
    if (over <= 0) return;
    // One turn: the name's own width and the gap before the copy, measured
    // while the copy is still hidden, before it is marked as long.
    const text = name.querySelector<HTMLElement>('.shelf-cart-text');
    const turn = (text?.offsetWidth ?? 0) + NAME_GAP;
    name.classList.add('shelf-cart-long');
    name.style.setProperty('--turn', `${turn}px`);
    // About 24px a second, with a rest each time the name is back at its start.
    name.style.setProperty('--turn-time', `${(turn / 24 / (1 - NAME_REST)).toFixed(1)}s`);
  }

  /**
   * The tags with their counts; CUSTOM is greyed out until there is a
   * custom course. Returns how much of the edge they take.
   */
  private fillTags(): number {
    const tags = courseFilters(this.courses).map(({ filter, label, count }) => {
      const b = button('shelf-tag', undefined, () => this.show(filter));
      b.setAttribute('aria-pressed', String(filter === this.tag));
      if (filter === 'custom' && count === 0) {
        b.disabled = true;
        b.title =
          'No custom courses yet: make one in the course editor, or save one in a friend’s room';
      }
      b.append(label, el('span', 'shelf-tag-count', String(count)));
      return b;
    });
    const last = tags[2];
    last.classList.add('shelf-tag-low');
    this.tags.replaceChildren(...tags);
    // The last hangs below the others, its string coming down between the first two.
    const [first, second, low] = tags.map((t) => t.offsetWidth);
    const between = first + TAG_GAP / 2;
    last.style.left = `${between}px`;
    return Math.max(first + TAG_GAP + second, between + low / 2);
  }

  /**
   * Puts the chosen cartridge in the middle and the ones before and after it
   * beside it, as many as fit, with one more out of view each side, so a step
   * slides each one place (in the CSS). Each has a level by how far it is from
   * the chosen one, nearer in front, so that as the row slides none goes
   * behind or in front of one it was not already behind or in front of.
   */
  private place(animate: boolean): void {
    const tagsWide = this.fillTags();
    const list = this.list();
    const at = list.findIndex((c) => c.id === this.chosen);
    const browse = this.courses.length >= BROWSE_FROM;
    this.all.hidden = !browse;
    this.fillBests(list[at]);

    // The chosen one is under the middle of the screen, the rest stacked either
    // side as deep as there is room for between the tags, at the edge's left
    // end, and the course editor, with ALL COURSES if it is there, at its right.
    const width = this.root.clientWidth;
    const mid = Math.round(width / 2);
    const near = CART_W + STEP_W + 2 * SPACE;
    const leftEnd = 4 * SPACE + tagsWide;
    this.all.style.setProperty('--past-maker', `${3 * SPACE + this.maker.offsetWidth}px`);
    const rightEnd = width - 4 * SPACE - this.maker.offsetWidth - (browse ? CART_W + 2 * SPACE : 0);
    /** How far the row reaches from the middle with `beside` either side, packed tight. */
    const reach = (beside: number): number =>
      beside === 0 ? CART_W / 2 + SPACE + STEP_W : near + CART_W / 2 + (beside - 1) * LEAST_PEEK;
    let beside = MOST_BESIDE;
    while (beside > 0 && mid - reach(beside) < leftEnd) beside--;
    while (beside > 0 && mid + reach(beside) > rightEnd) beside--;
    // The stacks loosen into what is left of the room each side.
    const peekIn = (room: number): number =>
      beside > 1 ? Math.min(PEEK, (room - near - CART_W / 2) / (beside - 1)) : PEEK;
    const peekBefore = peekIn(mid - leftEnd);
    const peekAfter = peekIn(rightEnd - mid);
    const xAt = (d: number): number => {
      if (d === 0) return mid;
      return mid + Math.sign(d) * (near + (Math.abs(d) - 1) * (d < 0 ? peekBefore : peekAfter));
    };

    const wanted = new Map<HTMLButtonElement, number>();
    if (at >= 0) {
      for (let d = -beside - 1; d <= beside + 1; d++) {
        const course = list[at + d];
        if (course) wanted.set(this.cartFor(course), d);
      }
    }
    for (const child of [...this.row.children]) {
      if (!wanted.has(child as HTMLButtonElement)) child.remove();
    }
    const moves = animate && this.root.isConnected && motion.on;
    // Without motion every one goes straight to its place; with it, only those
    // coming into the page do.
    const still = moves ? [...wanted.keys()].filter((c) => !c.isConnected) : [...wanted.keys()];
    for (const cart of still) cart.classList.add('shelf-still');
    for (const [cart, d] of wanted) {
      cart.style.setProperty('--x', `${xAt(d)}px`);
      cart.style.setProperty('--z', String(MOST_BESIDE + 2 - Math.abs(d)));
      cart.classList.toggle('shelf-far', Math.abs(d) > beside);
      // Dimmer the further off, and leaning away from the chosen one.
      cart.style.setProperty('--dim', String(d === 0 ? 1 : 0.8 - 0.1 * (Math.abs(d) - 1)));
      cart.style.setProperty('--lean', String(Math.sign(d)));
      cart.setAttribute('aria-pressed', String(d === 0));
      if (!cart.isConnected) this.row.append(cart);
    }
    for (const cart of still) this.fitLines(cart);
    if (still.length > 0) {
      void this.row.offsetWidth; // so they take their places before moving on
      for (const cart of still) cart.classList.remove('shelf-still');
    }

    // The rail runs under the cartridges in view, and its light under the middle.
    const railHalf = reach(beside) + 2 * SPACE;
    this.rail.style.left = `${mid - railHalf}px`;
    this.rail.style.width = `${2 * railHalf}px`;
    this.light.style.left = `${railHalf}px`;
    this.rail.hidden = at < 0;

    const stepX = CART_W / 2 + SPACE + STEP_W / 2;
    this.prev.style.setProperty('--x', `${mid - stepX}px`);
    this.next.style.setProperty('--x', `${mid + stepX}px`);
    // Not `disabled`, which would take the focus away, and the arrow keys with it.
    this.prev.setAttribute('aria-disabled', String(at <= 0));
    this.next.setAttribute('aria-disabled', String(at < 0 || at >= list.length - 1));
  }
}
