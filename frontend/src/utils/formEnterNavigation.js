import { openPickerOnEnter, pickedFromList, forgetPicker } from './selectEnterPicker';

const FOCUSABLE_SELECTOR = [
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([disabled]):not([readonly]):not([tabindex="-1"])',
  'input[data-enter-include]:not([disabled]):not([tabindex="-1"])',
  '[data-line-start]:not([disabled]):not([tabindex="-1"])',
  'input[data-erp-combobox-input]:not([disabled]):not([readonly]):not([tabindex="-1"])',
  'select:not([disabled]):not([tabindex="-1"])',
  'textarea:not([disabled]):not([readonly]):not([tabindex="-1"])',
  'button[data-enter-action="true"]:not([disabled]):not([tabindex="-1"])',
  'button[data-enter-nav="action"]:not([disabled]):not([tabindex="-1"])',
].join(',');

const CONTAINER_SELECTORS = [
  '[data-form-enter-nav]',
  '.classic-erp-window',
  'form',
  '.erp-form-container',
  '.erp-modal-body',
  '[role="dialog"]',
  '[data-erp-dialog]',
];

function isVisible(el) {
  if (!el?.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (el.getClientRects().length === 0) return false;
  return true;
}

export function findFormContainer(el) {
  if (!el?.closest) return null;
  for (const sel of CONTAINER_SELECTORS) {
    const found = el.closest(sel);
    if (found) return found;
  }
  return null;
}

export function getFocusableElements(container) {
  if (!container) return [];
  const list = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => {
    if (!isVisible(el)) return false;
    if (el.tabIndex === -1 || el.getAttribute('tabindex') === '-1') return false;
    if (el.getAttribute('data-enter-skip') === 'true') return false;
    const offHost = el.closest('[data-enter-nav="off"]');
    if (offHost && offHost !== el) return false;
    const skipEl = el.closest('[data-enter-skip]');
    if (skipEl && skipEl.getAttribute('data-enter-skip') !== 'false') {
      const explicitSkip = el.getAttribute('data-enter-skip') === 'true' ||
        (skipEl && !skipEl.classList.contains('erp-combobox') && skipEl.getAttribute('data-enter-skip') === 'true');
      if (explicitSkip) return false;
      const keepCombobox = el.hasAttribute('data-erp-combobox-input');
      if (!keepCombobox) return false;
    }
    return true;
  });
  return list
    .map((el, domIndex) => {
      const raw = el.getAttribute('data-enter-order');
      const order = raw != null && raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : 1000 + domIndex;
      return { el, order };
    })
    .sort((a, b) => a.order - b.order)
    .map((row) => row.el);
}

export function focusElement(el) {
  if (!el) return;
  el.focus();
  if (typeof el.select === 'function' && !['date', 'datetime-local', 'month', 'week', 'time'].includes(el.type)) {
    try {
      el.select();
    } catch {
      /* ignore */
    }
  }
}

function nextFocusableAfter(container, currentEl) {
  const focusable = getFocusableElements(container);
  const idx = focusable.indexOf(currentEl);
  if (idx !== -1) return focusable[idx + 1] || null;
  // Open combobox marks itself data-enter-skip, so the current input is
  // missing from the list. Still step to the next field after it.
  for (const el of focusable) {
    if (currentEl.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return el;
  }
  return null;
}

export function findEnterSaveButton(container) {
  if (!container) return null;
  const host = container.parentElement || container;
  return host.querySelector('[data-enter-save]:not([disabled])')
    || host.querySelector('button[data-action="save"]:not([disabled])')
    || host.querySelector('.classic-erp-btn.btn-save:not([disabled])')
    || host.querySelector('.classic-erp-btn.btn-green:not([disabled])')
    || container.querySelector('[data-enter-save]:not([disabled])')
    || container.querySelector('button[data-action="save"]:not([disabled])')
    || container.querySelector('.classic-erp-btn.btn-save:not([disabled])')
    || container.querySelector('.classic-erp-btn.btn-green:not([disabled])')
    || container.querySelector('.classic-erp-form-footer button.btn-blue:not([disabled])')
    || container.querySelector('.erp-bill-action-bar button.btn-blue:not([disabled])')
    || container.querySelector('button[type="submit"]:not([disabled])')
    // Save in the window's own footer (Modal footer sits outside the form body)
    || container.closest('[data-erp-dialog]')?.querySelector('.erp-modal-footer [data-enter-save]:not([disabled]), .erp-modal-footer button[data-action="save"]:not([disabled])')
    || null;
}

/** Next/previous cell in the same item line, so a line's own order wins over header data-enter-order. */
function siblingInLine(currentEl, step) {
  const row = currentEl?.closest?.('[data-line-grid] tbody tr');
  if (!row) return null;
  const usable = new Set(getFocusableElements(row));
  const cells = Array.from(row.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) => usable.has(el)); // DOM order
  const i = cells.indexOf(currentEl);
  return i === -1 ? null : cells[i + step] || null;
}

export function focusNextField(currentEl) {
  const container = findFormContainer(currentEl);
  if (!container) return false;

  const inLine = siblingInLine(currentEl, 1);
  if (inLine) {
    focusElement(inLine);
    return true;
  }

  const next = nextFocusableAfter(container, currentEl);
  if (next) {
    focusElement(next);
    return true;
  }

  const form = container.tagName === 'FORM' ? container : container.closest('form');
  if (form && !container.hasAttribute('data-form-enter-nav')) {
    return false;
  }

  // When reaching the end of the form fields, focus the Save button!
  const saveBtn = findEnterSaveButton(container);
  if (saveBtn && saveBtn !== currentEl) {
    saveBtn.focus();
    return true;
  }

  // A report window has no Save: the cursor lands on its Screen / Ok / Load button; Enter there runs it.
  const runBtn = findEnterRunButton(container);
  if (runBtn && runBtn !== currentEl) {
    runBtn.focus();
    return true;
  }

  return false;
}

const RUN_CAPTION = /^(screen|ok|load|load data|show|view|preview|display|go|report|generate|refresh|search|print preview)$/i;

/** The button that shows a report: one marked data-enter-run, else the first visible Screen / Ok / Load … */
export function findEnterRunButton(container) {
  if (!container) return null;
  const host = container.closest('[data-erp-dialog], [role="dialog"], .classic-erp-window') || container;
  const marked = host.querySelector('[data-enter-run]:not([disabled])');
  if (marked && isVisible(marked)) return marked;
  return Array.from(host.querySelectorAll('button:not([disabled])')).find((b) => {
    if (!isVisible(b) || b.tabIndex === -1) return false;
    const caption = String(b.textContent || '').replace(/\s+/g, ' ').trim().replace(/[.…]+$/, '');
    return RUN_CAPTION.test(caption);
  }) || null;
}

/**
 * After a dropdown's list was opened with Enter, choosing an item there moves the cursor on.
 * Runs after the window's own handlers (bubble phase on document), so a window that moves the cursor
 * itself has already taken the flag and this does nothing.
 */
export function handleSelectPicked(e) {
  const el = e.target;
  if (!(el instanceof HTMLSelectElement)) return;
  if (el.closest('[data-enter-nav="off"]') || el.closest('[data-line-grid]')) {
    pickedFromList(el);
    return;
  }
  if (!pickedFromList(el)) return;
  // let React apply the new value (it may re-render the next boxes) before moving on
  setTimeout(() => {
    if (document.activeElement === el) focusNextField(el);
  }, 0);
}

/**
 * The open list takes the Enter key-down that closes it; only its key-up reaches the page. That key-up on a
 * select whose list we opened = "chosen" (same value or not): replay it as the second Enter so the window's
 * usual Enter handling (app-wide or its own) moves the cursor on.
 */
export function handleSelectEnterUp(e) {
  const el = e.target;
  if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  if (!(el instanceof HTMLSelectElement) || el.dataset.pickerOpen !== '1') return;
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
}

export function handleSelectBlur(e) {
  forgetPicker(e.target);
}

/** Shift+Tab jumps from the item grid to the bottom block (transport, totals, then Enter saves). */
export function focusFormFooter(currentEl) {
  if (!(currentEl instanceof HTMLElement)) return false;
  const container = findFormContainer(currentEl);
  if (!container) return false;
  const footer = container.querySelector('[data-enter-footer]');
  if (!footer || footer.contains(currentEl)) return false;
  const first = getFocusableElements(footer)[0];
  if (first) {
    focusElement(first);
    first.scrollIntoView?.({ block: 'nearest' });
    return true;
  }
  const saveBtn = footer.querySelector('[data-enter-save]:not([disabled])') || findEnterSaveButton(container);
  if (saveBtn) {
    saveBtn.focus();
    return true;
  }
  return false;
}

export function focusPrevField(currentEl) {
  const container = findFormContainer(currentEl);
  if (!container) return false;

  const inLine = siblingInLine(currentEl, -1);
  if (inLine) {
    focusElement(inLine);
    return true;
  }

  const focusable = getFocusableElements(container);
  const idx = focusable.indexOf(currentEl);
  if (idx > 0) {
    const prev = focusable[idx - 1];
    if (prev) {
      focusElement(prev);
      return true;
    }
  }
  return false;
}

export function focusGridCell(currentEl, direction) {
  const td = currentEl.closest('td');
  const tr = currentEl.closest('tr');
  const tbody = tr?.closest('tbody') || tr?.parentElement;
  if (!td || !tr || !tbody) return false;

  const colIdx = Array.from(tr.children).indexOf(td);
  const rows = Array.from(tbody.querySelectorAll('tr'));
  const rowIdx = rows.indexOf(tr);

  if (direction === 'up' && rowIdx > 0) {
    const prevRow = rows[rowIdx - 1];
    const targetTd = prevRow.children[colIdx];
    const targetInput = targetTd?.querySelector(FOCUSABLE_SELECTOR);
    if (targetInput) {
      focusElement(targetInput);
      return true;
    }
  } else if (direction === 'down' && rowIdx < rows.length - 1) {
    const nextRow = rows[rowIdx + 1];
    const targetTd = nextRow.children[colIdx];
    const targetInput = targetTd?.querySelector(FOCUSABLE_SELECTOR);
    if (targetInput) {
      focusElement(targetInput);
      return true;
    }
  }
  return false;
}

function lineGridOf(el) {
  return el?.closest?.('[data-line-grid]') || null;
}

function addLineButton(grid) {
  if (!grid) return null;
  return grid.querySelector('[data-add-line]')
    || grid.parentElement?.querySelector('[data-add-line]')
    || grid.closest('.classic-erp-window, [data-erp-dialog], [role="dialog"]')?.querySelector('[data-add-line]')
    || null;
}

function focusLineStart(row) {
  if (!row) return false;
  const start = row.querySelector('[data-line-start]') || getFocusableElements(row)[0];
  if (!start) return false;
  focusElement(start);
  return true;
}

/** Enter on the last cell of a line moves to the next line, or adds one. Sr No stays 1, 2, 3… */
export function advanceGridLine(currentEl) {
  const grid = lineGridOf(currentEl);
  const row = currentEl?.closest?.('tbody tr');
  if (!grid || !row || !grid.contains(row)) return false;

  const focusable = getFocusableElements(row);
  const idx = focusable.indexOf(currentEl);
  if (idx === -1 || idx < focusable.length - 1) return false;

  // only real lines: a filler / "click to add a line" row after the last line has nothing to type in
  const isLine = (r) => !r.hasAttribute('data-add-line') && getFocusableElements(r).length > 0;
  const rows = Array.from(grid.querySelectorAll('tbody tr')).filter((r) => r === row || isLine(r));
  const rowIdx = rows.indexOf(row);
  if (rowIdx >= 0 && rowIdx < rows.length - 1) {
    return focusLineStart(rows[rowIdx + 1]);
  }

  const addBtn = addLineButton(grid);
  if (!addBtn || addBtn.disabled) return false;
  addBtn.click();
  setTimeout(() => {
    const fresh = Array.from(grid.querySelectorAll('tbody tr')).filter(isLine);
    focusLineStart(fresh[fresh.length - 1]);
  }, 50);
  return true;
}

function valueFullySelected(el) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return true;
  if (el.readOnly || el.disabled) return true;
  try {
    return el.selectionStart === 0 && el.selectionEnd === String(el.value || '').length;
  } catch {
    return true;
  }
}

/** Delete removes the current grid row (empty cell, full selection, or Shift/Ctrl+Delete). */
export function handleGridDeleteKey(e) {
  if (e.key !== 'Delete' || e.altKey || e.metaKey) return false;
  const el = e.target;
  if (!(el instanceof HTMLElement)) return false;
  const row = el.closest('[data-line-grid] tbody tr');
  if (!row) return false;
  const del = row.querySelector('[data-delete-line]:not([disabled])');
  if (!del) return false;

  const force = e.shiftKey || e.ctrlKey;
  const isField = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
  const empty = !isField || !String(el.value || '').trim();
  if (!force && !empty && !valueFullySelected(el)) return false;

  e.preventDefault();
  e.stopPropagation();
  del.click();
  return true;
}

export function shouldHandleFormNavigation(e) {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  if (e.defaultPrevented) return false;

  const target = e.target;
  if (!(target instanceof HTMLElement)) return false;

  const tag = target.tagName;
  const lineStart = target.hasAttribute('data-line-start');
  if (!lineStart && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA' && tag !== 'BUTTON') return false;

  // Elements with custom Enter actions or opting out of navigation
  if (target.dataset.enterAction === 'true') return false;
  if (target.closest('[data-enter-action="true"]')) return false;
  if (target.dataset.enterNav === 'off' || target.dataset.enterNav === 'action') return false;
  if (target.closest('[data-enter-nav="off"]')) return false;
  if (target.closest('[data-command-palette]')) return false;
  if (target.closest('[data-book-selection-modal]')) return false;
  if (target.closest('[data-find-modal]')) return false;
  if (target.closest('[data-enter-skip]')) return false;

  // Buttons should execute their click/action on Enter unless explicitly set to navigate
  if (tag === 'BUTTON' && target.dataset.enterNext !== 'true') return false;

  return true;
}

function inBillWindow(el) {
  // bill and master entry windows (they mark themselves data-erp-bill) and item lines
  if (el.closest('[data-line-grid], [data-erp-bill]')) return true;
  const win = el.closest('[data-erp-dialog], .classic-erp-window');
  return Boolean(win?.querySelector('[data-line-grid]'));
}

export function handleFormEnterKeyDown(e) {
  if (e.key !== 'Enter') return;

  // The box runs its own Enter (e.g. a new City opens its master window); arrows still navigate as usual.
  if (e.target?.dataset?.enterOwn === 'true') return;
  // a box that cannot stay blank (a bill line's item): its own Enter opens the list instead of moving on
  if (e.target?.dataset?.mustFill === 'true') return;

  // Preserve normal multiline newline behavior in textarea unless explicitly configured
  if (e.target?.tagName === 'TEXTAREA' && e.target.dataset?.enterNext !== 'true') {
    return;
  }

  if (e.shiftKey) {
    // Shift+Enter -> Go backwards to previous field
    if (e.target?.tagName === 'TEXTAREA') return;
    if (shouldHandleFormNavigation(e)) {
      const moved = focusPrevField(e.target);
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    return;
  }

  // A box that must be filled (Bill No *, Challan No *): Enter on it while it is empty stays there, as in
  // JSM — typing fast must never carry the cursor past an empty bill number.
  // data-enter-required="positive" (a compulsory amount) also refuses 0.
  const req = e.target;
  const rule = req?.dataset?.enterRequired;
  if ((rule === 'true' && !String(req.value ?? '').trim()) || (rule === 'positive' && !(Number(req.value) > 0))) {
    e.preventDefault();
    e.stopPropagation();
    try {
      req.setCustomValidity(req.dataset.enterRequiredMessage || 'This box is required');
      req.reportValidity();
      const clear = () => { req.setCustomValidity(''); req.removeEventListener('input', clear); };
      req.addEventListener('input', clear);
    } catch { /* not a form control that can show it */ }
    return;
  }

  if (!shouldHandleFormNavigation(e)) return;

  // A dropdown in a report / filter window: the first Enter shows its list, as in JSM; picking moves on.
  // Bill windows (with an item grid) keep Enter = next box, so bill entry stays one key per box.
  if (e.target.tagName === 'SELECT' && !inBillWindow(e.target) && openPickerOnEnter(e)) return;

  if (advanceGridLine(e.target)) {
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  const moved = focusNextField(e.target);
  if (moved) {
    e.preventDefault();
    e.stopPropagation();
  }
}

/**
 * ← / → on a button moves to the previous / next button on the same row (New, Save, Find, Edit, Delete,
 * Print, Exit ... at the bottom of every form). Enter still presses the focused button.
 */
export function moveAlongButtonRow(e) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return false;
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented) return false;
  const target = e.target;
  if (!(target instanceof HTMLElement) || target.tagName !== 'BUTTON') return false;
  if (target.closest('[data-arrow-nav="off"], [role="menu"], [role="listbox"], [role="tablist"], .erp-menu-bar, [data-find-modal]')) return false;
  const box = target.getBoundingClientRect();
  const midY = box.top + box.height / 2;
  // the row = enabled, visible buttons near the focused one whose middle sits on the same line
  let scope = target.parentElement;
  for (let up = 0; scope && up < 3 && scope.querySelectorAll('button').length < 2; up += 1) scope = scope.parentElement;
  if (!scope) return false;
  const row = Array.from(scope.querySelectorAll('button')).filter((b) => {
    if (b.disabled || !isVisible(b) || b.tabIndex === -1) return false;
    const r = b.getBoundingClientRect();
    return Math.abs(r.top + r.height / 2 - midY) <= Math.max(6, box.height / 2);
  }).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
  const idx = row.indexOf(target);
  if (idx < 0) return false;
  const nextIdx = e.key === 'ArrowRight'
    ? (idx + 1) % row.length
    : (idx - 1 + row.length) % row.length;
  const next = row[nextIdx];
  if (!next) return false;
  e.preventDefault();
  e.stopPropagation();
  next.focus();
  return true;
}

export function handleFormArrowKeyDown(e) {
  if (!shouldHandleFormNavigation(e)) return;

  const target = e.target;
  const isInput = target.tagName === 'INPUT';
  const isSelect = target.tagName === 'SELECT';
  const isTextarea = target.tagName === 'TEXTAREA';

  // Do not hijack arrows inside textarea with multiline text
  if (isTextarea) return;

  // Do not hijack arrows inside native date/time inputs
  if (isInput && ['date', 'datetime-local', 'time', 'month', 'week'].includes(target.type)) {
    return;
  }

  // Arrow Up / Down in Table Grids (e.g. Sales / Purchase line items)
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    // If it's a combobox dropdown or select, let combobox/native select handle up/down
    if (target.hasAttribute('data-erp-combobox-input') || isSelect) return;

    const dir = e.key === 'ArrowUp' ? 'up' : 'down';
    const moved = focusGridCell(target, dir);
    if (moved) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }

  // Number inputs report no caret (selectionStart is null), and a cell entered by keyboard has its
  // whole value selected — both count as being at the edge, so one arrow press moves on.
  const caretless = isInput && (target.selectionStart == null || (
    target.selectionStart === 0 && target.selectionEnd === String(target.value ?? '').length
  ));

  // Left Arrow: Move to previous field if at start of input
  if (e.key === 'ArrowLeft') {
    let atStart = false;
    if (isInput) {
      try {
        atStart = caretless || (target.selectionStart === 0 && target.selectionEnd === 0);
      } catch {
        atStart = true;
      }
    } else {
      atStart = true;
    }

    if (atStart) {
      const moved = focusPrevField(target);
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
    return;
  }

  // Right Arrow: Move to next field if at end of input
  if (e.key === 'ArrowRight') {
    let atEnd = false;
    if (isInput) {
      try {
        atEnd = caretless || target.selectionStart === target.value.length;
      } catch {
        atEnd = true;
      }
    } else {
      atEnd = true;
    }

    if (atEnd) {
      const moved = focusNextField(target);
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }
}
