/**
 * JSM-style Enter on a dropdown: the first Enter opens its list; picking an item there (Enter) sets it
 * and the cursor goes on to the next box. If the list is closed without a change, the next Enter moves on.
 *
 * openPickerOnEnter(e)  — call from the Enter keydown of a <select>; true = the list was opened (stop there).
 * pickedFromList(el)    — call from the change event; true = the change came from that list (move on).
 *
 * The app-wide Enter handler and a window's own handler may both see the same key press; the answer
 * for one key press is remembered so the list is not opened and then closed again by the second caller.
 */
const FLAG = 'pickerOpen';
const answered = new WeakMap();

function decide(e) {
  const el = e.target;
  if (!el || el.tagName !== 'SELECT' || e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
  if (el.disabled || el.multiple || el.size > 1) return false;
  if (el.dataset[FLAG] === '1') {
    delete el.dataset[FLAG]; // list was shown already: this Enter moves on
    return false;
  }
  if (typeof el.showPicker !== 'function') return false;
  try {
    el.showPicker();
  } catch {
    return false;
  }
  el.dataset[FLAG] = '1';
  return true;
}

export function openPickerOnEnter(e) {
  const key = e.nativeEvent || e;
  let opened = answered.get(key);
  if (opened === undefined) {
    opened = decide(e);
    answered.set(key, opened);
  }
  if (opened) {
    e.preventDefault();
    e.stopPropagation();
  }
  return opened;
}

export function pickedFromList(el) {
  if (!el || el.tagName !== 'SELECT' || el.dataset[FLAG] !== '1') return false;
  delete el.dataset[FLAG];
  return true;
}

/** A select that loses focus forgets that its list was opened. */
export function forgetPicker(el) {
  if (el && el.tagName === 'SELECT') delete el.dataset[FLAG];
}
