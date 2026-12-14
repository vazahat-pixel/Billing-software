/**
 * JSM's date boxes are masked "dd/mm/yyyy" boxes in overwrite mode: the cursor starts on the day and
 * every digit typed replaces the digit under it, so "15" changes only the day and "15052026" types a
 * whole new date — nothing has to be deleted first. This makes every date box in the app work so:
 *
 *  - native <input type="date"> (bill / voucher forms): digits are taken here, in dd mm yyyy order
 *    whatever the Windows locale is, and the date is set as soon as it is a real date;
 *  - text date boxes marked data-date="1" (the JSM report forms): the digit under the cursor is
 *    replaced and the cursor moves past it (skipping the "/").
 *
 * The keyboard arrives on the day; a mouse click starts where it was clicked (day, month or year).
 * Backspace in a full text date only steps back, so the digits after it never slide along; with the
 * whole date selected it empties the box as usual. Enter, Tab and the rest are left alone.
 */

const pos = new WeakMap(); // native date input -> { idx, digits, value, seg: part the browser highlights }
const SEG_START = { day: 0, month: 2, year: 4 };

const pad = (n, w) => String(n).padStart(w, '0');

function isoToDigits(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (m) return `${m[3]}${m[2]}${m[1]}`;
  const t = new Date();
  return `${pad(t.getDate(), 2)}${pad(t.getMonth() + 1, 2)}${t.getFullYear()}`;
}

function digitsToIso(d) {
  const dd = Number(d.slice(0, 2));
  const mm = Number(d.slice(2, 4));
  const yyyy = Number(d.slice(4, 8));
  if (!(mm >= 1 && mm <= 12) || !(dd >= 1) || !(yyyy >= 1900 && yyyy <= 2999)) return null;
  const last = new Date(yyyy, mm, 0).getDate();
  if (dd > last) return null;
  return `${yyyy}-${pad(mm, 2)}-${pad(dd, 2)}`;
}

const valueSetter = () => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;

/** Set the value the way a user would, so React's onChange runs. */
function setValue(el, v) {
  valueSetter().call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function nativeState(el) {
  let st = pos.get(el);
  if (!st) st = { idx: 0, digits: isoToDigits(el.value), value: el.value, seg: segmentOrder()[0] };
  // picked from the calendar, or set by the form: go on from the date now in the box
  else if (el.value && el.value !== st.value) st = { ...st, digits: isoToDigits(el.value), value: el.value };
  pos.set(el, st);
  return st;
}

export function overwriteNativeDate(el, digit) {
  const st = nativeState(el);
  if (st.idx >= 8) st.idx = 0;
  st.digits = st.digits.slice(0, st.idx) + digit + st.digits.slice(st.idx + 1);
  st.idx += 1;
  const iso = digitsToIso(st.digits);
  if (iso && iso !== el.value) {
    st.value = iso;
    setValue(el, iso);
  }
  return st;
}

/** Order the browser shows a native date in, e.g. ['day','month','year']. */
const segmentOrder = () => new Intl.DateTimeFormat(navigator.language || 'en-GB').formatToParts(new Date(2026, 3, 1))
  .map((p) => p.type).filter((t) => t in SEG_START);

/** Part of the date at x (px from where the text starts); past the text (calendar icon) = day. */
export function segmentAt(x, order, digitW, slashW) {
  let end = 0;
  for (const seg of order) {
    end += digitW * (seg === 'year' ? 4 : 2) + slashW;
    if (x < end) return seg;
  }
  return 'day';
}

function clickedSegment(el, clientX) {
  const cs = getComputedStyle(el);
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const left = el.getBoundingClientRect().left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
  // Chrome pads each part by 1px on both sides
  return segmentAt(clientX - left, segmentOrder(), ctx.measureText('0').width, ctx.measureText('/').width + 2);
}

/** Text "dd/mm/yyyy" box: replace the digit at the cursor. Returns the new value and cursor. */
export function overwriteTextDate(value, selStart, selEnd, digit) {
  const v = String(value || '');
  // the whole text selected (e.g. reached with Enter): start again from the day, keeping the rest
  let at = selStart === 0 && selEnd === v.length ? 0 : selStart;
  if (v.length < 10) {
    // still being typed from empty: just add the digit and format
    const d = (v.slice(0, at).replace(/\D/g, '') + digit + v.slice(selEnd).replace(/\D/g, '')).slice(0, 8);
    const out = [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
    const digitsBefore = v.slice(0, at).replace(/\D/g, '').length + 1;
    let caret = 0;
    for (let seen = 0; caret < out.length && seen < digitsBefore; caret += 1) if (/\d/.test(out[caret])) seen += 1;
    if (out[caret] === '/') caret += 1;
    return { value: out, caret };
  }
  if (at >= 10) at = 0;
  if (v[at] === '/') at += 1;
  const out = v.slice(0, at) + digit + v.slice(at + 1);
  let caret = at + 1;
  if (out[caret] === '/') caret += 1;
  if (caret >= 10) caret = 10;
  return { value: out, caret };
}

/** Backspace / Delete in a full text date: where the cursor goes, or null to let the box handle it. */
export function stepTextDate(value, selStart, selEnd, key) {
  const v = String(value || '');
  if (v.length !== 10 || (selStart === 0 && selEnd === 10)) return null;
  if (selStart !== selEnd) return selStart;
  if (key === 'Delete') return Math.min(10, v[selStart + 1] === '/' ? selStart + 2 : selStart + 1);
  return Math.max(0, v[selStart - 1] === '/' ? selStart - 2 : selStart - 1);
}

const carets = new WeakMap();
function setCaret(el, at) {
  carets.set(el, at);
  const put = () => {
    try { if (document.activeElement === el && carets.get(el) === at) el.setSelectionRange(at, at); } catch { /* not focusable */ }
  };
  put();
  requestAnimationFrame(put); // again after React has drawn the value
}

// Chrome fires focusin on a native date box again when its value is set while focused (no focusout):
// only a real arrival from another element restarts typing on the day.
let focusedEl = null;
let clickedEl = null;
function onFocusOut(e) {
  if (e.target === focusedEl && e.relatedTarget !== focusedEl) focusedEl = null;
}

function onMouseDown(e) {
  const el = e.target;
  clickedEl = el instanceof HTMLInputElement ? el : null;
  if (!clickedEl) return;
  if (el.type === 'date') {
    pos.delete(el);
    const st = nativeState(el);
    st.seg = clickedSegment(el, e.clientX);
    st.idx = SEG_START[st.seg];
  } else if (el.dataset.date === '1') carets.delete(el); // the click places the cursor
}
function onMouseUp() { clickedEl = null; }

function onFocusIn(e) {
  const el = e.target;
  if (!(el instanceof HTMLInputElement)) return;
  const again = el === focusedEl;
  focusedEl = el;
  if (again || el === clickedEl) return;
  if (el.type === 'date') pos.delete(el); // start again on the day
  else if (el.dataset.date === '1') setCaret(el, 0); // JSM puts the cursor on the day, overwrite mode
}

/** The browser clears / moves between the parts itself; typing goes on in the part it highlights. */
function onNativeEditKey(el, key) {
  const st = nativeState(el);
  if (key.startsWith('Arrow')) {
    const order = segmentOrder();
    st.seg = order[order.indexOf(st.seg) + (key === 'ArrowRight' ? 1 : -1)] || st.seg;
  }
  st.idx = SEG_START[st.seg];
}

function onKeyDown(e) {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return;
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const isText = el.dataset.date === '1' && el.type !== 'date';
  if (!/^\d$/.test(e.key)) {
    if (isText) carets.delete(el); // a moved cursor is not put back
    if (el.type === 'date' && /^(Backspace|Delete|ArrowLeft|ArrowRight)$/.test(e.key)) onNativeEditKey(el, e.key);
    else if (isText && (e.key === 'Backspace' || e.key === 'Delete')) {
      const at = stepTextDate(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0, e.key);
      if (at == null) return;
      e.preventDefault();
      setCaret(el, at);
    }
    return;
  }
  if (el.type === 'date') {
    e.preventDefault();
    e.stopPropagation();
    overwriteNativeDate(el, e.key);
    return;
  }
  if (isText) {
    e.preventDefault();
    e.stopPropagation();
    const { value, caret } = overwriteTextDate(el.value, el.selectionStart ?? 0, el.selectionEnd ?? 0, e.key);
    setValue(el, value);
    setCaret(el, caret);
  }
}

let installed = false;
export function installDateOverwrite() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('focusin', onFocusIn, true);
  window.addEventListener('focusout', onFocusOut, true);
  window.addEventListener('keydown', onKeyDown, true);
}
