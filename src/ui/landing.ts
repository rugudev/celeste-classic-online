import type { OverlayCallbacks } from './overlay.ts';
import { isLanding, showsLandingPage, type LandingScreen, type ScreenName } from './screens.ts';
import type { ConnectionError } from '../net/connection.ts';
import { MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';
import { CODE_LENGTH, normaliseRoomCode } from '../net/transport.ts';
import { editorLink, roomCount, showAuthor, showBests, type CourseCard } from './course-card.ts';
import { CourseGrid } from './course-grid.ts';
import { CourseShelf } from './course-shelf.ts';
import { button, el } from './dom.ts';
import type { MenuPlace } from './menu-keys.ts';
import {
  IDLE_CLIMBER_SPRITE,
  KEY_SPRITE,
  SUMMIT_FLAG_SPRITE,
  blocksIcon,
  climberGroupIcon,
  flagIcon,
  pixelText,
  spriteIcon,
  trophyIcon,
  uiIcon,
} from './icons.ts';

const GITHUB_URL = 'https://github.com/rugudev/celeste-classic-online';
/** You in red, then the first two colours a room hands out. */
const TOGETHER_COLOURS = [8, 10, 13] as const;

/**
 * A share link that has been opened: the room, and who sent it.
 *
 * The name is what turns a five-character code into an invitation. It costs
 * nothing - no server knows it, it rides along in the link the host copied -
 * and without it an arriving friend is shown a code and a form.
 */
export interface Invite {
  code: string;
  /** The host's name, or '' if the link did not carry one. */
  from: string;
}

type TitleStep = 'choose' | 'together' | 'courses';

export class Landing {
  readonly panel = el('div', 'overlay');
  private readonly titleView = el('div', 'screen');
  private readonly titleChoose = el('div', 'title-body');
  private readonly titleTogether = el('div', 'title-body');
  private readonly titleCourses = el('div', 'title-body course-page');
  private readonly titleTools = el('div', 'card-tools');
  private readonly backButton = button('tool-btn tool-back hidden', undefined, () =>
    this.setTitleStep('choose'),
  );
  /** Your records, in the corner the back arrow takes on the other steps. */
  private readonly recordsButton = button('tool-btn tool-records', undefined, () =>
    this.callbacks.onOpenRecords(),
  );
  private readonly inviteView = el('div', 'screen');
  /**
   * What the card says while connecting: laid over the card the connection was
   * started from, in place of its body, so the card keeps its size and place.
   */
  private readonly connectingBody = el('div', 'title-body connecting');
  private readonly errorView = el('div', 'screen');
  private readonly titleSteps = el('div', 'title-steps');
  /** The invitation's own body, which connecting takes the place of. */
  private readonly inviteBody = el('div', 'title-body');
  private readonly inviteSteps = el('div', 'title-steps');

  /**
   * Which course solo play and hosting use: a banner of its first room with
   * its name and size, one button that opens the course page.
   */
  private soloChoice: HTMLElement | undefined;
  private readonly cardSettings = button('tool-btn', undefined, () =>
    this.callbacks.onOpenSettings(),
  );
  private readonly choiceOpen = button('course-banner', undefined, () =>
    this.setTitleStep('courses'),
  );
  private readonly choiceThumb = el('img', 'course-banner-pic');
  private readonly choiceName = el('span', 'course-choice-name');
  private readonly choiceRooms = el('span');
  private readonly choiceAuthor = el('span', 'course-choice-author');
  private readonly choiceBests = el('span', 'course-choice-bests');
  /** The course page: every course as a square of its first room, the chosen one lit. */
  private readonly courseGrid = new CourseGrid((id) => this.pickCourse(id));
  /**
   * The courses as cartridges across the screen's foot, on the wide landing
   * page in place of the banner. The overlay puts it in the canvas's column.
   */
  readonly shelf = new CourseShelf(
    (id) => this.pickCourse(id),
    () => this.setTitleStep('courses'),
    (id) => this.callbacks.onOpenRecords(id),
  );

  private readonly nameInput = el('input', 'field');
  private readonly codeInput = el('input', 'field code');
  private readonly joinHint = el('p', 'hint');

  /**
   * Who you are, as one widget rather than a field that appears for
   * multiplayer and vanishes for solo. There is only ever one of it: it is
   * moved into whichever screen is showing.
   */
  private readonly identityRow = el('label', 'row');
  private readonly titleIdentity = el('div', 'slot');
  private readonly inviteIdentity = el('div', 'slot');

  private readonly inviteHeading = el('h1', 'invited');
  private readonly inviteRoom = el('p', 'hint');
  private readonly connectingText = el('p', 'big');
  private readonly errorHeading = el('h2', 'modal-heading');
  private readonly errorText = el('p', 'big');
  private readonly errorActions = el('div', 'row actions');
  private readonly retryButton = button('primary modal-cta', 'TRY AGAIN', () => this.retry());
  private screen: ScreenName = 'title';
  /** The landing screen shown last: connecting is shown on its card. */
  private from: LandingScreen = 'title';
  get current(): ScreenName {
    return this.screen;
  }

  /** Which step of the title card is on show: mode choice, multiplayer lobby or courses. */
  private titleStep: TitleStep = 'choose';
  /** The room the error screen's "try again" would rejoin, if any. */
  private retryCode: string | null = null;

  constructor(
    private readonly callbacks: OverlayCallbacks,
    private readonly sprites: Uint8Array,
    private readonly cardMuteButton: HTMLButtonElement,
  ) {
    this.buildTitle();
    this.buildInvite();
    this.buildConnecting();
    this.buildError();
    this.panel.append(this.titleView, this.inviteView, this.errorView);
  }

  /**
   * Two-step title card: pick solo or multiplayer up front, then host or join
   * a room on the second view without leaving the card. Source, write-up and
   * settings sit as pixel-icon buttons at the foot of the card, with the back
   * arrow opposite them on the bottom left (Back B) when in Climb Together.
   */
  private buildTitle(): void {
    const heading = el('h1', 'headline');
    heading.append(el('span', 'sr-only', 'race to the summit'), pixelText('race to the summit', 3));
    const sub = el(
      'p',
      'lede',
      'Climb with friends, live in your browser. No account, no install.',
    );

    const modeButton = (
      icon: SVGSVGElement,
      label: string,
      onClick: () => void,
    ): HTMLButtonElement => {
      const btn = button('mode-choice', undefined, onClick);
      const slot = el('span', 'mode-slot');
      slot.append(icon);
      btn.append(slot, el('span', '', label));
      return btn;
    };

    const soloChoice = modeButton(
      spriteIcon(this.sprites, IDLE_CLIMBER_SPRITE, 3),
      'CLIMB SOLO',
      () => this.callbacks.onSolo(),
    );
    this.soloChoice = soloChoice;
    const togetherChoice = modeButton(
      climberGroupIcon(this.sprites, TOGETHER_COLOURS, 3),
      'CLIMB TOGETHER',
      () => this.setTitleStep('together'),
    );
    const original = el('a', '', 'Celeste Classic');
    original.href = 'https://maddymakesgamesinc.itch.io/celesteclassic';
    original.target = '_blank';
    original.rel = 'noopener noreferrer';
    const credit = el('p', 'game-credit');
    credit.append('A fan-made port of ', original, '.');
    this.buildCourseChoice();
    this.buildCoursePage();
    this.titleChoose.append(sub, this.choiceOpen, soloChoice, togetherChoice, credit);

    this.buildIdentity();

    const togetherHead = el('div', 'together-head');
    const togetherBadge = el('span', 'together-badge');
    togetherBadge.append(climberGroupIcon(this.sprites, TOGETHER_COLOURS, 3));
    togetherHead.append(togetherBadge, el('span', 'together-title', 'CLIMB TOGETHER'));

    const hostButton = button('primary icon-btn', undefined, () =>
      this.callbacks.onHost(this.name),
    );
    hostButton.append(
      spriteIcon(this.sprites, SUMMIT_FLAG_SPRITE, 3),
      el('span', '', 'HOST A ROOM'),
    );

    this.codeInput.type = 'text';
    this.codeInput.maxLength = CODE_LENGTH;
    this.codeInput.placeholder = 'ROOM CODE';
    this.codeInput.setAttribute('aria-label', 'Room code');
    this.codeInput.autocomplete = 'off';
    // Enter joins (menu-keys.ts goes by this too).
    this.codeInput.enterKeyHint = 'go';
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value.toUpperCase();
      this.joinHint.textContent = '';
    });
    this.codeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.tryJoin();
    });
    const joinButton = button('icon-btn', undefined, () => this.tryJoin());
    joinButton.append(spriteIcon(this.sprites, KEY_SPRITE, 3), el('span', '', 'JOIN'));

    const joinRow = el('div', 'row join');
    joinRow.append(this.codeInput, joinButton);

    this.titleTogether.append(togetherHead, this.titleIdentity, hostButton, joinRow, this.joinHint);

    this.backButton.setAttribute('aria-label', 'Back');
    this.backButton.title = 'Back (Esc)';
    this.backButton.append(uiIcon('back'));

    const github = el('a', 'tool-btn');
    github.href = GITHUB_URL;
    github.target = '_blank';
    github.rel = 'noopener noreferrer';
    github.title = 'Source code on GitHub';
    github.setAttribute('aria-label', github.title);
    github.append(uiIcon('code'));

    this.cardSettings.setAttribute('aria-label', 'Settings');
    this.cardSettings.append(uiIcon('gear'));

    this.recordsButton.append(trophyIcon(2), 'RECORDS');
    this.recordsButton.title = 'Your best times and past climbs';

    this.titleTools.append(
      this.backButton,
      this.recordsButton,
      github,
      this.cardMuteButton,
      this.cardSettings,
    );

    // The steps share one cell of a grid, so the card is as tall as the
    // tallest and does not change size from one step to the next.
    this.titleSteps.append(this.titleChoose, this.titleTogether, this.titleCourses);
    this.titleView.classList.add('lobby');
    this.titleView.append(heading, this.titleSteps, this.titleTools);
    this.setTitleStep('choose');
  }

  /** What the keyboard moves through on the card, if there is one. */
  get menuPlace(): MenuPlace | null {
    const root = this.card;
    if (!root) return null;
    if (this.screen !== 'title') return { id: this.screen, root };
    const id = `title ${this.titleStep}`;
    return this.titleStep === 'choose' && this.soloChoice
      ? { id, root, first: this.soloChoice }
      : { id, root };
  }

  /** One step back on the title card; false on its first. */
  stepBack(): boolean {
    if (this.titleStep === 'choose') return false;
    this.setTitleStep('choose');
    return true;
  }

  /** The course before or after the chosen one, where the page shows which that is. */
  stepCourse(by: number): void {
    if (this.titleStep === 'choose' || this.shelf.root.checkVisibility()) this.shelf.step(by);
  }

  setTitleStep(step: TitleStep): void {
    const from = this.titleStep;
    this.titleStep = step;
    this.syncTitleStep();
    if (step !== 'together') this.joinHint.textContent = '';
    if (from === 'courses' && step === 'choose') this.choiceOpen.focus();
    if (step === 'courses') this.courseGrid.focusChosen();
  }

  /** Shows the title card's step, or none of them while connecting. */
  private syncTitleStep(): void {
    const { titleStep: step } = this;
    const connecting = this.screen === 'connecting';
    const shown: Record<TitleStep, HTMLElement> = {
      choose: this.titleChoose,
      together: this.titleTogether,
      courses: this.titleCourses,
    };
    for (const [name, body] of Object.entries(shown)) {
      setStepOn(body, name === step && !connecting);
    }
    setStepOn(this.titleTools, !connecting);
    this.backButton.classList.toggle('hidden', step === 'choose');
    this.recordsButton.classList.toggle('hidden', step !== 'choose');
    // Escape opens them from the first step only: from the others it goes back.
    this.cardSettings.title = step === 'choose' ? 'Settings (Esc)' : 'Settings';
  }

  /** The title step's course banner: the room, the name and size, and where it leads. */
  private buildCourseChoice(): void {
    this.choiceThumb.alt = '';
    const rooms = el('span', 'course-choice-rooms');
    rooms.append(flagIcon(2), this.choiceRooms);
    const text = el('span', 'course-choice-text');
    text.append(this.choiceName, rooms, this.choiceBests, this.choiceAuthor);
    // The call to action, in words, in the bottom right corner.
    this.choiceOpen.append(this.choiceThumb, text, el('span', 'course-go', 'CHANGE COURSE >'));
  }

  private buildCoursePage(): void {
    // The squares scroll in an area of their own, so the card keeps its size
    // and the way to make a course stays put however many there are.
    const grid = this.courseGrid;
    const make = editorLink('course-make');
    // The editor both makes courses and changes them, so the strip names the place.
    make.append(blocksIcon(2), 'OPEN THE COURSE EDITOR >');
    this.titleCourses.setAttribute('aria-label', 'Choose a course');
    this.titleCourses.append(grid.tabs, grid.search, grid.scroll, grid.bests, make);
  }

  /** A course picked on the course page or the shelf: the other follows. */
  private pickCourse(id: string): void {
    this.courseGrid.select(id);
    this.shelf.select(id);
    this.showCourse();
    this.callbacks.onPickCourse(id);
  }

  /** The chosen course, on the title step's button and lit among the course page's squares. */
  private showCourse(): void {
    const course = this.courseGrid.selectedCard;
    if (!course) return;
    const rooms = roomCount(course.rooms);
    this.choiceThumb.src = course.picture;
    this.choiceName.textContent = course.title.toUpperCase();
    this.choiceRooms.textContent = rooms;
    showBests(this.choiceBests, course);
    showAuthor(this.choiceAuthor, course);
    this.choiceOpen.setAttribute(
      'aria-label',
      `Course: ${course.title}${course.author ? ` by ${course.author}` : ''}, ${rooms}. See all courses`,
    );
    this.choiceOpen.title = 'See all courses';
  }

  /** The courses to choose between, and which is chosen. */
  setCourses(courses: readonly CourseCard[], selected: string): void {
    const chosen = courses.find((c) => c.id === selected)?.id ?? courses[0]?.id ?? '';
    this.courseGrid.setCourses(courses, chosen);
    this.shelf.setCourses(courses, chosen);
    this.showCourse();
  }

  /** The nickname field, shared between the title and invite screens. */
  private buildIdentity(): void {
    this.nameInput.type = 'text';
    this.nameInput.maxLength = MAX_NAME_LENGTH;
    this.nameInput.placeholder = 'your name';
    this.nameInput.setAttribute('aria-label', 'your name');
    this.nameInput.addEventListener('input', () => this.callbacks.onNameChange(this.name));
    this.nameInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      // On an invitation there is only one thing Enter can mean. On the title
      // a typed code says which of the two the player is after.
      if (this.screen === 'invite' || this.codeInput.value.trim()) this.tryJoin();
      else this.callbacks.onHost(this.name);
    });
    this.identityRow.append(el('span', 'label', 'name'), this.nameInput);
  }

  /**
   * Arriving by link is its own screen, because it is its own intention.
   *
   * Someone who followed an invitation wants one thing, and showing them the
   * whole menu - with "play solo" as its loudest element and the join button
   * below a divider - puts everything except that one thing in their way.
   */
  private buildInvite(): void {
    // Someone followed a link to a particular room: joining it is the primary
    // action, with a secondary exit to the landing page if they'd rather climb
    // solo or host their own room.
    const joinBtn = button('primary icon-btn', undefined, () => this.tryJoin());
    joinBtn.append(spriteIcon(this.sprites, KEY_SPRITE, 3), el('span', '', 'JOIN THE ROOM'));
    const homeBtn = button('modal-action', 'MAIN MENU', () => this.callbacks.onLeave());
    this.inviteView.classList.add('lobby');
    this.inviteBody.append(this.inviteRoom, this.inviteIdentity, joinBtn, homeBtn);
    this.inviteSteps.append(this.inviteBody);
    this.inviteView.append(this.inviteHeading, this.inviteSteps);
  }

  /**
   * Opens a share link as an invitation rather than as a prefilled form. Only
   * from the title or another invite: a link arriving mid-climb (a pasted hash,
   * a back button) must not throw anyone out of the room they are in.
   */
  setInvite(invite: Invite): boolean {
    const code = normaliseRoomCode(invite.code);
    if (!code) return false;

    const from = sanitiseName(invite.from);
    this.codeInput.value = code;
    this.inviteHeading.textContent = from
      ? `${from} invited you to climb`
      : 'you have been invited to climb';
    this.inviteRoom.textContent = `ROOM ${code}`;
    return true;
  }

  private buildConnecting(): void {
    const heading = el('h2', 'modal-heading');
    heading.append(el('span', 'sr-only', 'connecting'), pixelText('connecting', 3));
    this.connectingText.setAttribute('role', 'status');
    this.connectingBody.append(
      heading,
      this.connectingText,
      button('modal-action', 'CANCEL', () => this.callbacks.onLeave()),
    );
  }

  /**
   * Every exit from here is a way forward. The old screen offered only "back",
   * which dropped the code and left retyping it as the sole way to try again.
   */
  private buildError(): void {
    this.setErrorHeading('disconnected');
    this.errorActions.append(
      button('modal-action', 'PLAY SOLO', () => this.callbacks.onSolo()),
      button('modal-action', 'BACK', () => this.callbacks.onLeave()),
    );
    this.errorView.append(this.errorHeading, this.errorText, this.retryButton, this.errorActions);
  }

  private setErrorHeading(title: string): void {
    this.errorHeading.replaceChildren(el('span', 'sr-only', title), pixelText(title, 3));
  }

  private retry(): void {
    const code = this.retryCode;
    if (!code) return;
    this.callbacks.onJoin(code, this.name);
  }

  /** Ends the session with a reason, a heading that fits it, and a way on. */
  showError(detail: ConnectionError): void {
    const code = detail.retryCode ? normaliseRoomCode(detail.retryCode) : null;
    this.retryCode = code;
    this.setErrorHeading(detail.title);
    this.errorText.textContent = detail.message;
    this.retryButton.textContent = code ? `TRY ${code} AGAIN` : 'TRY AGAIN';
    this.retryButton.classList.toggle('hidden', code === null);
    // Keep the code to hand, so leaving this screen lands on a filled-in join.
    if (code) this.codeInput.value = code;
  }

  private tryJoin(): void {
    const code = normaliseRoomCode(this.codeInput.value);
    if (!code) {
      // Say what is wrong rather than silently doing nothing. The alphabet
      // omits I, O, 0 and 1 precisely so they cannot be misread.
      this.joinHint.textContent = `Room codes are ${CODE_LENGTH} letters or digits, with no I, O, 0 or 1.`;
      return;
    }
    this.joinHint.textContent = '';
    this.callbacks.onJoin(code, this.name);
  }

  // -- state ---------------------------------------------------------------

  get name(): string {
    return this.nameInput.value.trim();
  }

  setName(name: string): void {
    this.nameInput.value = name;
  }

  show(screen: ScreenName, detail: string) {
    const prev = this.screen;
    this.screen = screen;
    if (isLanding(screen)) this.from = screen;
    const { card } = this;

    this.panel.classList.toggle('hidden', card === null);
    // The landing page lets the room behind it show through.
    this.panel.classList.toggle('landing', showsLandingPage(screen));
    for (const view of [this.titleView, this.inviteView, this.errorView]) {
      view.classList.toggle('hidden', view !== card);
    }
    this.showConnecting(screen === 'connecting', detail);
    // One nickname field, moved to whichever screen is asking for it.
    if (screen === 'title') {
      this.titleIdentity.append(this.identityRow);
      this.joinHint.textContent = '';
      // Cancelling or backing out of an error lands back on the multiplayer
      // form so a prefilled room code is still right there; everything else
      // starts at the mode choice.
      this.setTitleStep(
        (prev === 'connecting' || prev === 'error') && this.titleStep === 'together'
          ? 'together'
          : 'choose',
      );
    } else if (screen === 'invite') {
      this.inviteIdentity.append(this.identityRow);
    }
  }

  /**
   * Swaps the card's body for the status and CANCEL, or back. Everything else
   * on the page stays to look at, but only CANCEL can be used.
   */
  private showConnecting(on: boolean, detail: string): void {
    if (on) {
      (this.from === 'title' ? this.titleSteps : this.inviteSteps).append(this.connectingBody);
      this.connectingText.textContent = detail || 'connecting...';
    } else {
      this.connectingBody.remove();
    }
    this.syncTitleStep();
    setStepOn(this.inviteBody, !on);
    this.shelf.root.inert = on;
  }

  /** Whether a landing screen (title or invite) is up. Not while connecting. */
  get landing(): boolean {
    return isLanding(this.screen);
  }

  /** The landing screen shown last, whose page and card stay up while connecting. */
  get landingScreen(): LandingScreen {
    return this.from;
  }

  /** The card on show, to lay the page out around, or null in a game. */
  get card(): HTMLElement | null {
    if (this.screen === 'error') return this.errorView;
    if (!showsLandingPage(this.screen)) return null;
    return this.from === 'title' ? this.titleView : this.inviteView;
  }
}

/** Shows a part of a card, or leaves only the space it takes. */
function setStepOn(part: HTMLElement, on: boolean): void {
  part.classList.toggle('step-off', !on);
  // Out of the tab order and the accessibility tree while it only holds space.
  part.inert = !on;
}

/** Reads one parameter from a `#key=value&...` URL hash. */
function hashParam(hash: string, key: string): string | null {
  const match = new RegExp(`[#&]${key}=([^&]+)`, 'i').exec(hash);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** Reads a whole `#room=CODE&from=NAME` share link, if there is one. */
export function inviteFromHash(hash: string = location.hash): Invite | null {
  const code = roomCodeFromHash(hash);
  if (!code) return null;
  // Untrusted: it comes from a URL anyone can edit, so it is cleaned up the
  // same way a name off the wire is before being shown.
  const from = hashParam(hash, 'from');
  return { code, from: from ? sanitiseName(from) : '' };
}

/** Reads a `#room=CODE` share link, if there is one. */
export function roomCodeFromHash(hash: string = location.hash): string | null {
  const raw = hashParam(hash, 'room');
  return raw ? normaliseRoomCode(raw) : null;
}
