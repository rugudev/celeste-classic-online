import type { OverlayCallbacks, ScreenName } from './overlay.ts';
import type { ConnectionError } from '../net/connection.ts';
import { MAX_NAME_LENGTH, sanitiseName } from '../net/protocol.ts';
import { CODE_LENGTH, normaliseRoomCode } from '../net/transport.ts';
import { button, el } from './dom.ts';
import {
  IDLE_CLIMBER_SPRITE,
  KEY_SPRITE,
  SUMMIT_FLAG_SPRITE,
  climberGroupIcon,
  flagIcon,
  pixelText,
  spriteIcon,
  uiIcon,
} from './icons.ts';
import type { Preferences } from './settings.ts';
import { SettingsControls } from './settings-menu.ts';
import type { SettingsPreviewBank } from './settings-preview.ts';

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

/** What the course picker shows of one course. */
export interface CourseCard {
  id: string;
  title: string;
  /** Rooms up to and including the summit. */
  rooms: number;
  /** Whether it carries recorded clears: the title race plays them when it is picked. */
  raced: boolean;
  /** Made in this browser's editor, rather than shipped with the game. */
  mine: boolean;
  /** Its first room, as a picture (a data URL), or '' for none. */
  picture: string;
}

type CourseTab = 'all' | 'builtin' | 'mine';
type TitleStep = 'choose' | 'together' | 'courses';

/** Squares to a row on the course page; up and down move by this many. */
const GRID_COLUMNS = 3;
/** Past this many courses the picker offers a search field. */
const SEARCH_FROM = 9;

export class Landing {
  readonly panel = el('div', 'overlay');
  private readonly titleView = el('div', 'screen');
  private readonly titleChoose = el('div', 'title-body');
  private readonly titleTogether = el('div', 'title-body');
  private readonly titleCourses = el('div', 'title-body course-page');
  private readonly landingSettingsView = el('div', 'screen settings hidden');
  readonly landingSettings: SettingsControls;
  private landingSettingsOpen = false;
  private settingsReturnFocus: HTMLElement | null = null;
  private readonly titleTools = el('div', 'card-tools');
  private readonly backButton = button('tool-btn tool-back hidden', undefined, () =>
    this.setTitleStep('choose'),
  );
  private readonly inviteView = el('div', 'screen');
  private readonly connectingView = el('div', 'screen');
  private readonly errorView = el('div', 'screen');
  private readonly views: Readonly<Partial<Record<ScreenName, HTMLElement>>> = {
    title: this.titleView,
    invite: this.inviteView,
    connecting: this.connectingView,
    error: this.errorView,
  };

  /**
   * Which course solo play and hosting use, as a quiet row rather than a
   * third big button: < and > flip through the courses here, and the course
   * itself, its room and name, opens the course page with all of them.
   */
  private readonly courseRow = el('div', 'course-row');
  private readonly coursePrev = button('course-flip', '<', () => this.flipCourse(-1));
  private readonly courseNext = button('course-flip', '>', () => this.flipCourse(1));
  private readonly choiceOpen = button('course-open', undefined, () =>
    this.setTitleStep('courses'),
  );
  private readonly choicePic = el('span', 'course-pic');
  private readonly choiceThumb = el('img');
  private readonly choiceName = el('span', 'course-choice-name');
  private readonly choiceRooms = el('span');
  /** The course page: every course as a square of its first room, the chosen one lit. */
  private readonly courseTabs = el('div', 'course-tabs');
  private readonly courseSearch = el('input', 'field course-search');
  private readonly courseGrid = el('div', 'course-grid');
  private readonly gridNone = el('p', 'hint', 'No course matches.');
  private courses: readonly CourseCard[] = [];
  private selectedCourse = '';
  private courseTab: CourseTab = 'all';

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
    previews?: SettingsPreviewBank,
  ) {
    this.landingSettings = new SettingsControls(
      (patch) => this.callbacks.onPreferencesChange(patch),
      { ...(previews ? { previews } : {}) },
    );

    this.buildTitle();
    this.buildLandingSettings();
    this.buildInvite();
    this.buildConnecting();
    this.buildError();
    this.panel.append(
      this.titleView,
      this.inviteView,
      this.landingSettingsView,
      this.connectingView,
      this.errorView,
    );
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
    this.titleChoose.append(sub, this.courseRow, soloChoice, togetherChoice, credit);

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
    this.backButton.title = 'Back';
    this.backButton.append(uiIcon('back'));

    const github = el('a', 'tool-btn');
    github.href = GITHUB_URL;
    github.target = '_blank';
    github.rel = 'noopener noreferrer';
    github.title = 'Source code on GitHub';
    github.setAttribute('aria-label', github.title);
    github.append(uiIcon('code'));

    const cardSettings = button('tool-btn', undefined, () => this.callbacks.onOpenSettings());
    cardSettings.setAttribute('aria-label', 'Settings');
    cardSettings.title = 'Settings (Esc)';
    cardSettings.append(uiIcon('gear'));

    this.titleTools.append(this.backButton, github, this.cardMuteButton, cardSettings);

    // The steps share one cell of a grid, so the card is as tall as the
    // tallest and does not change size from one step to the next.
    const steps = el('div', 'title-steps');
    steps.append(this.titleChoose, this.titleTogether, this.titleCourses);
    this.titleView.classList.add('lobby');
    this.titleView.append(heading, steps, this.titleTools);
    this.setTitleStep('choose');
  }

  setTitleStep(step: TitleStep): void {
    const from = this.titleStep;
    this.titleStep = step;
    const shown: Record<TitleStep, HTMLElement> = {
      choose: this.titleChoose,
      together: this.titleTogether,
      courses: this.titleCourses,
    };
    for (const [name, body] of Object.entries(shown)) {
      const on = name === step;
      body.classList.toggle('step-off', !on);
      // Out of the tab order and the accessibility tree while it only holds space.
      body.inert = !on;
    }
    this.backButton.classList.toggle('hidden', step === 'choose');
    if (step !== 'together') this.joinHint.textContent = '';
    if (from === 'courses' && step === 'choose') this.choiceOpen.focus();
    if (step === 'courses')
      this.squares()
        .find((b) => b.getAttribute('aria-pressed') === 'true')
        ?.focus();
  }

  /** The title step's course row: <, the course (room, name and size), >. */
  private buildCourseChoice(): void {
    this.coursePrev.setAttribute('aria-label', 'Previous course');
    this.courseNext.setAttribute('aria-label', 'Next course');
    this.choiceThumb.alt = '';
    this.choicePic.append(this.choiceThumb);
    const rooms = el('span', 'course-choice-rooms');
    rooms.append(flagIcon(2), this.choiceRooms);
    const text = el('span', 'course-choice-text');
    // Read out when < or > changes the course.
    text.setAttribute('aria-live', 'polite');
    text.append(this.choiceName, rooms);
    this.choiceOpen.append(this.choicePic, text);
    this.courseRow.append(this.coursePrev, this.choiceOpen, this.courseNext);
  }

  /** The course before or after the chosen one, wrapping round. */
  private flipCourse(by: number): void {
    const n = this.courses.length;
    if (n < 2) return;
    const at = this.courses.findIndex((c) => c.id === this.selectedCourse);
    this.pickCourse(this.courses[(at + by + n) % n].id);
  }

  private buildCoursePage(): void {
    this.courseTabs.setAttribute('role', 'group');
    this.courseTabs.setAttribute('aria-label', 'Show');
    this.courseSearch.type = 'search';
    this.courseSearch.placeholder = 'search courses';
    this.courseSearch.setAttribute('aria-label', 'Search courses');
    this.courseSearch.addEventListener('input', () => this.fillGrid());
    this.courseGrid.setAttribute('role', 'group');
    this.courseGrid.setAttribute('aria-label', 'Courses');
    this.courseGrid.addEventListener('keydown', (e) => this.moveInGrid(e));

    const make = el('a', 'course-make', 'make your own course');
    make.href = './editor.html';
    this.titleCourses.setAttribute('aria-label', 'Choose a course');
    this.titleCourses.append(
      this.courseTabs,
      this.courseSearch,
      this.courseGrid,
      this.gridNone,
      make,
    );
  }

  private squares(): HTMLButtonElement[] {
    return [...this.courseGrid.querySelectorAll<HTMLButtonElement>('button.course-square')];
  }

  /** The arrow keys move between squares, a row at a time for up and down. */
  private moveInGrid(e: KeyboardEvent): void {
    const step: Partial<Record<string, number>> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -GRID_COLUMNS,
      ArrowDown: GRID_COLUMNS,
    };
    const by = step[e.key];
    if (by === undefined) return;
    const all = this.squares();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 ? undefined : all[at + by];
    if (next) {
      next.focus();
      e.preventDefault();
    }
  }

  private pickCourse(id: string): void {
    if (id === this.selectedCourse) return;
    this.selectedCourse = id;
    this.showCourse();
    this.callbacks.onCourseChange?.(id);
  }

  /** The tabs, only once there are courses of your own to tell apart. */
  private fillTabs(): void {
    const mine = this.courses.filter((c) => c.mine).length;
    const tabs: readonly [CourseTab, string, number][] = [
      ['all', 'ALL', this.courses.length],
      ['builtin', 'BUILT-IN', this.courses.length - mine],
      ['mine', 'YOURS', mine],
    ];
    if (mine === 0) this.courseTab = 'all';
    this.courseTabs.classList.toggle('hidden', mine === 0);
    this.courseTabs.replaceChildren(
      ...tabs.map(([tab, label, count]) => {
        const b = button('course-tab', undefined, () => {
          this.courseTab = tab;
          this.fillTabs();
          this.fillGrid();
        });
        b.setAttribute('aria-pressed', String(tab === this.courseTab));
        b.append(label, el('span', 'course-tab-count', ` ${count}`));
        return b;
      }),
    );
  }

  /** The squares the tab and the search let through. */
  private fillGrid(): void {
    const query = this.courseSearch.value.trim().toLowerCase();
    const shown = this.courses.filter(
      (c) =>
        (this.courseTab === 'all' || c.mine === (this.courseTab === 'mine')) &&
        c.title.toLowerCase().includes(query),
    );
    this.courseGrid.replaceChildren(
      ...shown.map((course) => {
        const b = button('course-square', undefined, () => this.pickCourse(course.id));
        b.dataset.id = course.id;
        const rooms = `${course.rooms} ${course.rooms === 1 ? 'room' : 'rooms'}`;
        b.title = `${course.title} · ${rooms}`;
        b.setAttribute(
          'aria-label',
          `${course.title}, ${rooms}${course.raced ? ', race recorded' : ''}`,
        );
        const pic = el('span', 'course-square-pic');
        if (course.picture) {
          const art = el('img', 'course-square-art');
          art.src = course.picture;
          art.alt = '';
          pic.append(art);
        }
        if (course.raced) pic.append(el('span', 'course-raced', '✓'));
        // How long a climb it is: the summit flag and the number of rooms.
        const size = el('span', 'course-rooms');
        size.append(flagIcon(2), String(course.rooms));
        pic.append(size);
        b.append(pic, el('span', 'course-square-name', course.title));
        return b;
      }),
    );
    this.gridNone.classList.toggle('hidden', shown.length > 0);
    this.markChosen();
  }

  private markChosen(): void {
    for (const b of this.squares()) {
      b.setAttribute('aria-pressed', String(b.dataset.id === this.selectedCourse));
    }
  }

  /** The chosen course, on the title step's button and lit among the course page's squares. */
  private showCourse(): void {
    const course = this.courses.find((c) => c.id === this.selectedCourse);
    if (!course) return;
    const rooms = `${course.rooms} ${course.rooms === 1 ? 'room' : 'rooms'}`;
    this.choiceThumb.src = course.picture;
    this.choiceName.textContent = course.title.toUpperCase();
    this.choiceRooms.textContent = rooms;
    this.choiceOpen.setAttribute(
      'aria-label',
      `Course: ${course.title}, ${rooms}. See all courses`,
    );
    this.choiceOpen.title = 'See all courses';
    this.markChosen();
  }

  /** The courses to choose between, and which is chosen. */
  setCourses(courses: readonly CourseCard[], selected: string): void {
    this.courses = courses;
    this.selectedCourse = courses.find((c) => c.id === selected)?.id ?? courses[0]?.id ?? '';
    this.courseSearch.classList.toggle('hidden', courses.length < SEARCH_FROM);
    // Nothing to flip to with one course; the course still opens the page, to make your own.
    this.coursePrev.classList.toggle('hidden', courses.length < 2);
    this.courseNext.classList.toggle('hidden', courses.length < 2);
    this.fillTabs();
    this.fillGrid();
    this.showCourse();
  }

  private buildLandingSettings(): void {
    const heading = el('h2', 'headline');
    heading.append(el('span', 'sr-only', 'settings'), pixelText('settings', 3));
    const back = button('tool-btn tool-back', undefined, () => this.closeLandingSettings());
    back.setAttribute('aria-label', 'Back');
    back.title = 'Back (Esc)';
    back.append(uiIcon('back'));
    const tools = el('div', 'card-tools');
    tools.append(back);
    this.landingSettingsView.setAttribute('aria-label', 'Settings');
    // Only the controls scroll, so the heading and the tools stay where the
    // title card has them.
    const controls = el('div', 'card-scroll');
    controls.append(this.landingSettings.root);
    this.landingSettingsView.append(heading, controls, tools);
  }

  /** Replace the landing card's contents, preserving the screen and any form input. */
  openLandingSettings(prefs: Readonly<Preferences>): void {
    if (!this.landing || this.landingSettingsOpen) return;
    const active = document.activeElement;
    this.settingsReturnFocus = active instanceof HTMLElement ? active : null;
    this.landingSettings.sync(prefs);
    this.landingSettingsOpen = true;
    const card = this.views[this.screen];
    // Take the card's height, so opening settings doesn't resize the card
    // and its tools stay put; settings taller than that scroll inside it.
    const height = card?.getBoundingClientRect().height ?? 0;
    this.landingSettingsView.style.height = height > 0 ? `${height}px` : '';
    card?.classList.add('hidden');
    this.landingSettingsView.classList.remove('hidden');
    this.callbacks.onLayoutChange?.();
    this.landingSettings.focusFirst();
  }

  closeLandingSettings(restoreFocus = true): void {
    if (!this.landingSettingsOpen) return;
    this.landingSettings.hidePreview();
    this.landingSettingsOpen = false;
    this.landingSettingsView.classList.add('hidden');
    this.landingSettingsView.style.height = '';
    this.views[this.screen]?.classList.remove('hidden');
    const back = this.settingsReturnFocus;
    this.settingsReturnFocus = null;
    this.callbacks.onLayoutChange?.();
    if (restoreFocus && back?.isConnected) back.focus();
  }

  get isLandingSettingsOpen(): boolean {
    return this.landingSettingsOpen;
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
    this.inviteView.append(
      this.inviteHeading,
      this.inviteRoom,
      this.inviteIdentity,
      joinBtn,
      homeBtn,
    );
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
    this.connectingView.append(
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
    this.closeLandingSettings(false);
    const prev = this.screen;
    this.screen = screen;
    const inGame = !this.views[screen];

    this.panel.classList.toggle('hidden', inGame);
    // The landing screens let the room behind them show through.
    this.panel.classList.toggle('landing', screen === 'title' || screen === 'invite');
    for (const [name, view] of Object.entries(this.views)) {
      view.classList.toggle('hidden', name !== screen);
    }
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

    if (screen === 'connecting') this.connectingText.textContent = detail || 'connecting...';
  }

  /** Whether a landing screen (title or invite) is up. */
  get landing(): boolean {
    return this.screen === 'title' || this.screen === 'invite';
  }

  /** The card on show, to lay the page out around, or null in a game. */
  get card(): HTMLElement | null {
    if (this.landingSettingsOpen) return this.landingSettingsView;
    return this.views[this.screen] ?? null;
  }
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
