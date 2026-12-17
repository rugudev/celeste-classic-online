import type { OverlayCallbacks } from './overlay.ts';
import { MAX_CHAT_LENGTH } from '../net/protocol.ts';
import type { ChatEvent } from '../net/session.ts';
import { uiIcon } from './icons.ts';
import { cssColour } from '../engine/palette.ts';
import { ghostColour } from '../ghosts/render.ts';
import { button, el } from './dom.ts';

/** Your own Madeline keeps red hair across the game, mountain gauge and roster. */
const SELF_COLOUR = cssColour(8);
/** Cap DOM chat history so long climbing sessions stay lightweight. */
const MAX_CHAT_HISTORY = 100;
/** How long an incoming chat toast stays visible when chat is closed. */
const CHAT_TOAST_MS = 4000;

export class RoomChat {
  private readonly chatBox = el('div', 'chat-box hidden');
  private readonly chatFeed = el('div', 'chat-feed');
  private readonly chatForm = el('form', 'chat-form');
  private readonly chatInput = el('input', 'field chat-input');
  private readonly chatSendBtn = el('button', 'console-btn chat-send', 'SEND');
  readonly chatOverlay = el('div', 'overlay chat-overlay hidden');
  private readonly chatSheet = el('div', 'screen chat-sheet');
  private readonly chatSheetBody = el('div', 'chat-sheet-body');
  readonly chatToast = el('div', 'chat-toast hidden');
  readonly roomTabBadge = el('span', 'unread-badge hidden');
  readonly chatToggleButton = button('topbar-icon chat-toggle', undefined, () =>
    this.setChatSheetOpen(!this.chatSheetOpen),
  );
  private readonly chatToggleBadge = el('span', 'unread-dot hidden');
  /** Whether the narrow/touch chat overlay is open. */
  private chatSheetOpen = false;
  private unreadCount = 0;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  private wideGame = false;
  private peerCount = 1;
  constructor(
    private readonly callbacks: Pick<OverlayCallbacks, 'onChatFocus' | 'onSendChat'>,
    private readonly consoleRoomPane: HTMLElement,
    private readonly consoleHostAlone: HTMLElement,
    private readonly showRoom: () => void,
  ) {
    this.chatToggleButton.append(uiIcon('chat'), this.chatToggleBadge);
    this.chatToggleButton.setAttribute('aria-label', 'Room chat');
    this.chatToggleButton.title = 'Room chat (T)';
    this.chatFeed.setAttribute('role', 'log');
    this.chatFeed.setAttribute('aria-live', 'polite');
    this.chatFeed.setAttribute('aria-label', 'Room chat');

    this.chatInput.type = 'text';
    this.chatInput.maxLength = MAX_CHAT_LENGTH;
    this.chatInput.placeholder = '[T] Message room · [Esc] climb';
    this.chatInput.setAttribute('aria-label', 'Room chat message');
    this.chatInput.autocomplete = 'off';
    this.chatInput.addEventListener('focus', () => this.callbacks.onChatFocus?.());
    this.chatInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this.chatInput.blur();
      if (this.chatSheetOpen) this.setChatSheetOpen(false);
    });

    this.chatSendBtn.type = 'submit';
    this.chatForm.append(this.chatInput, this.chatSendBtn);
    this.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const raw = this.chatInput.value;
      if (raw.trim().length > 0 && !this.callbacks.onSendChat(raw)) return;
      this.chatInput.value = '';
      // The caret stays where it is. A conversation is several messages, and
      // handing the keyboard straight back to Madeline meant clicking into the
      // field again for every one of them. Escape gives her the keyboard back,
      // and the placeholder says so the moment the field empties.
    });

    this.chatBox.append(this.chatFeed, this.chatForm);

    const sheetHead = el('div', 'console-head');
    const sheetTitle = el('span', 'console-code', 'ROOM CHAT');
    const closeBtn = button('console-btn', 'CLOSE', () => this.setChatSheetOpen(false));
    sheetHead.append(sheetTitle, closeBtn);
    this.chatSheet.setAttribute('role', 'dialog');
    this.chatSheet.setAttribute('aria-label', 'Room chat');
    this.chatSheet.append(sheetHead, this.chatSheetBody);
    this.chatOverlay.append(this.chatSheet);
    this.chatOverlay.addEventListener('click', (e) => {
      if (e.target === this.chatOverlay) this.setChatSheetOpen(false);
    });

    this.chatToast.setAttribute('aria-live', 'polite');
  }

  reset() {
    this.chatFeed.replaceChildren();
    this.chatInput.value = '';
    this.peerCount = 1;
    this.closeChatSheet();
    this.clearUnread();
  }

  mount(wide: boolean, count = this.peerCount) {
    this.wideGame = wide;
    this.peerCount = count;
    if (wide) this.closeChatSheet();
    this.mountChat();
  }

  private mountChat(): void {
    const showAlone = this.wideGame && this.peerCount <= 1 && !this.chatFeed.childElementCount;
    this.consoleHostAlone.classList.toggle('hidden', !showAlone);
    if (this.wideGame) {
      if (this.chatBox.parentElement !== this.consoleRoomPane) {
        this.consoleRoomPane.append(this.chatBox);
      }
      this.chatBox.classList.toggle('hidden', showAlone);
    } else {
      if (this.chatBox.parentElement !== this.chatSheetBody) {
        this.chatSheetBody.append(this.chatBox);
      }
      this.chatBox.classList.remove('hidden');
    }
  }

  private setChatSheetOpen(open: boolean): void {
    const next = open && !this.wideGame;
    if (next === this.chatSheetOpen) return;
    this.chatSheetOpen = next;
    this.chatOverlay.classList.toggle('hidden', !next);
    if (next) {
      this.mountChat();
      this.clearUnread();
      this.scrollChatToBottom();
    } else if (document.activeElement === this.chatInput) {
      this.chatInput.blur();
    }
  }

  /** Closes the narrow/touch chat sheet, if it is open. */
  closeChatSheet(): void {
    this.setChatSheetOpen(false);
  }

  get isChatSheetOpen(): boolean {
    return this.chatSheetOpen;
  }

  /** Brings chat into view (switching tabs or opening the narrow sheet) and focuses it. */
  openChatInput(): void {
    if (this.wideGame) {
      this.showRoom();
      this.consoleHostAlone.classList.add('hidden');
      this.chatBox.classList.remove('hidden');
    } else {
      this.setChatSheetOpen(true);
    }
    this.clearUnread();
    this.chatInput.focus();
  }

  private isChatVisible(): boolean {
    return this.wideGame
      ? !this.consoleRoomPane.classList.contains('hidden') &&
          !this.chatBox.classList.contains('hidden')
      : this.chatSheetOpen;
  }

  private syncUnreadBadges(): void {
    const hasUnread = this.unreadCount > 0;
    this.roomTabBadge.textContent = this.unreadCount > 9 ? '9+' : String(this.unreadCount);
    this.roomTabBadge.classList.toggle('hidden', !hasUnread);
    this.chatToggleBadge.classList.toggle('hidden', !hasUnread);
  }

  clearUnread(): void {
    if (this.unreadCount > 0) {
      this.unreadCount = 0;
      this.syncUnreadBadges();
    }
    this.hideToast();
  }

  private hideToast(): void {
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.chatToast.classList.add('hidden');
  }

  private showToast(event: ChatEvent): void {
    const who = el('span', 'chat-who', event.name || 'unnamed');
    who.style.color = event.isSelf ? SELF_COLOUR : cssColour(ghostColour(event.colour));
    this.chatToast.replaceChildren(who, el('span', 'chat-text', event.text));
    this.chatToast.classList.remove('hidden');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.hideToast(), CHAT_TOAST_MS);
  }

  private scrollChatToBottom(): void {
    this.chatFeed.scrollTop = this.chatFeed.scrollHeight;
  }

  /** Appends a chat or system line to the room feed and updates unread / toast state. */
  addChat(event: ChatEvent): void {
    const nearBottom =
      this.chatFeed.scrollHeight - this.chatFeed.scrollTop - this.chatFeed.clientHeight < 36;

    const row = el('div', event.kind === 'system' ? 'chat-msg sys' : 'chat-msg');
    if (event.kind === 'system') {
      row.textContent = `· ${event.text}`;
    } else {
      const who = el('span', 'chat-who', event.name || 'unnamed');
      who.style.color = event.isSelf ? SELF_COLOUR : cssColour(ghostColour(event.colour));
      row.append(who, el('span', 'chat-text', event.text));
    }
    this.chatFeed.append(row);

    while (this.chatFeed.childElementCount > MAX_CHAT_HISTORY) {
      this.chatFeed.firstElementChild?.remove();
    }

    this.mountChat();
    if (event.isSelf || nearBottom) this.scrollChatToBottom();

    if (event.kind === 'chat' && !event.isSelf && !this.isChatVisible()) {
      this.unreadCount++;
      this.syncUnreadBadges();
      this.showToast(event);
    }
  }
}
