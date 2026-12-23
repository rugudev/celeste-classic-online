/**
 * The ▾ beside the course's name and the menu it opens: your courses in this
 * browser, and Delete. Our own code (MIT).
 */

import { button, el } from '../ui/dom.ts';
import { editorIcon } from '../ui/icons.ts';
import type { Draft } from './draft.ts';
import { loadDrafts } from './saved.ts';

interface CourseMenuOptions {
  /** The course being edited. */
  shown: () => Draft;
  onOpen: (draft: Draft) => void;
  onDelete: () => void;
}

export class CourseMenu {
  readonly toggle = button('ed-switch', undefined, () => {
    if (this.menu.classList.contains('hidden')) this.open();
    else this.close();
  });
  readonly menu = el('div', 'ed-menu hidden');

  constructor(private readonly options: CourseMenuOptions) {
    this.toggle.title = 'Your courses, and Delete';
    this.toggle.setAttribute('aria-label', 'Switch course');
    this.toggle.setAttribute('aria-haspopup', 'menu');
    this.toggle.setAttribute('aria-expanded', 'false');
    this.toggle.append(editorIcon('caret'));
    this.menu.setAttribute('role', 'menu');
    this.menu.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      this.close();
      this.toggle.focus();
      e.stopPropagation();
    });
    window.addEventListener('pointerdown', (e) => {
      const target = e.target as Node;
      if (!this.menu.contains(target) && !this.toggle.contains(target)) this.close();
    });
  }

  /** The course shown is marked, and Delete is under a line. */
  private open(): void {
    const current = this.options.shown();
    // A new course is not stored until its first edit, but is still the one shown.
    const drafts = loadDrafts();
    if (!drafts.some((draft) => draft.id === current.id)) drafts.unshift(current);
    const items = drafts.map((draft) => {
      const shown = draft.id === current.id;
      const rooms = Math.max(0, draft.levels.length - 1);
      const b = button(shown ? 'on' : '', undefined, () => {
        this.close();
        if (!shown) this.options.onOpen(draft);
      });
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(shown));
      b.append(
        el('span', 'ed-menu-mark', shown ? '●' : ''),
        el('span', 'ed-menu-name', draft.title || 'Untitled'),
        el('span', 'ed-menu-count', `${rooms} ${rooms === 1 ? 'room' : 'rooms'}`),
      );
      return b;
    });
    const remove = button('danger', undefined, () => {
      this.close();
      this.options.onDelete();
    });
    remove.setAttribute('role', 'menuitem');
    remove.append(editorIcon('trash'), `Delete “${current.title || 'Untitled'}”…`);
    this.menu.replaceChildren(
      el('span', 'ed-menu-label', 'your courses, in this browser'),
      ...items,
      el('hr'),
      remove,
    );
    this.menu.classList.remove('hidden');
    this.toggle.setAttribute('aria-expanded', 'true');
    items.find((b) => b.classList.contains('on'))?.focus();
  }

  private close(): void {
    this.menu.classList.add('hidden');
    this.toggle.setAttribute('aria-expanded', 'false');
  }
}
