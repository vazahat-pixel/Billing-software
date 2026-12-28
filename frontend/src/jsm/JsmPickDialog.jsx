import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PICK_LABELS } from './screenPicks';

/**
 * JSM's tick-list window (FRM_LISTVIEW), opened by Book "2-Selected", Company and Category Wise. All by keyboard:
 * type to find, Space (or Enter on a found name) ticks, Enter moves to the second list and then closes with Ok,
 * Esc closes without changing anything.
 */
export default function JsmPickDialog({ lists, options, value, info = {}, onDone, onCancel }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(lists.map((k) => [k, value[k] || []])));
  const [at, setAt] = useState(0);
  const [row, setRow] = useState(0);
  const [query, setQuery] = useState('');
  const boxRef = useRef(null);
  const key = lists[at];
  const all = useMemo(() => (options[key] || []).map((o) => (typeof o === 'object' ? o : { id: o, name: String(o) })), [options, key]);
  const q = query.toUpperCase();
  const shown = q ? all.filter((o) => o.name.toUpperCase().includes(q)) : all;
  const cur = Math.min(row, Math.max(0, shown.length - 1));
  const ticked = new Set(draft[key]);

  useEffect(() => { boxRef.current?.focus(); }, [at]);

  const toggle = (o) => {
    if (!o) return;
    setDraft((d) => {
      const next = new Set(d[key]);
      if (next.has(o.id)) next.delete(o.id); else next.add(o.id);
      return { ...d, [key]: [...next] };
    });
  };
  const go = () => {
    if (at < lists.length - 1) { setAt(at + 1); setRow(0); setQuery(''); } else onDone(draft);
  };
  const onKey = (e) => {
    // the parameter screen behind this window listens for Esc and Alt+letter too
    e.stopPropagation();
    e.nativeEvent.stopImmediatePropagation?.();
    if (e.ctrlKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setDraft((d) => ({ ...d, [key]: d[key].length === all.length ? [] : all.map((o) => o.id) }));
      return;
    }
    if (e.altKey || e.ctrlKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 12, PageUp: -12 }[e.key];
    if (step) { e.preventDefault(); setRow(Math.max(0, Math.min(shown.length - 1, cur + step))); return; }
    if (e.key === 'Home') { e.preventDefault(); setRow(0); return; }
    if (e.key === 'End') { e.preventDefault(); setRow(Math.max(0, shown.length - 1)); return; }
    if (e.key === 'Escape') { e.preventDefault(); if (query) { setQuery(''); setRow(0); } else onCancel(); return; }
    if (e.target.tagName === 'BUTTON') return;
    if (e.key === ' ' && !query) { e.preventDefault(); toggle(shown[cur]); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (query) { if (shown.length) { toggle(shown[cur]); setQuery(''); setRow(0); } } else go();
      return;
    }
    if (e.key === 'Backspace') { e.preventDefault(); setQuery((s) => s.slice(0, -1)); setRow(0); return; }
    if (e.key.length === 1) { e.preventDefault(); setQuery((s) => s + e.key); setRow(0); }
  };

  return (
    <div className="jsmp-back" role="presentation">
      <div className="jsmp-window" role="dialog" aria-modal="true" aria-label={`Select ${PICK_LABELS[key] || key}`} ref={boxRef} tabIndex={-1} onKeyDown={onKey} data-enter-skip="true">
        <div className="jsm-titlebar">
          <span>{`Select ${PICK_LABELS[key] || key}${lists.length > 1 ? ` (${at + 1}/${lists.length})` : ''}`}</span>
        </div>
        <div className="jsmp-find">{query ? <><b>{query}</b>{` - ${shown.length} of ${all.length}`}</> : 'Type to find. Space = tick, Ctrl+A = all, Enter = Ok. Nothing ticked = all.'}</div>
        <div className="jsmp-list">
          {shown.map((o, i) => (
            <label key={String(o.id)} className={i === cur ? 'is-hit' : ''} ref={i === cur ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onMouseDown={() => setRow(i)}>
              <input type="checkbox" tabIndex={-1} checked={ticked.has(o.id)} onChange={() => { toggle(o); boxRef.current?.focus(); }} />
              <span className="jsmp-name">{o.name || '(blank)'}</span>
              <span className="jsmp-info">{(o.info || (key === 'parties' ? info[o.name] : null) || []).filter(Boolean).join(', ')}</span>
            </label>
          ))}
          {!shown.length && <div className="jsmp-none">{all.length ? 'No match' : 'Nothing to select in this company'}</div>}
        </div>
        <div className="jsmp-bar">
          <span>{`${draft[key].length} selected`}</span>
          <button type="button" className="jsmf-button" onClick={go}><u>O</u>k</button>
          <button type="button" className="jsmf-button" onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
