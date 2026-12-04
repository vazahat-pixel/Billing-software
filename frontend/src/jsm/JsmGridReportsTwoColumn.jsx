import React, { useState, useEffect, useRef } from 'react';
import { formatNumber } from './jcGrid';
import { accel } from './winforms';

/**
 * JSM's "GridReports" window (not the single-table "Report Control" grid every other rebuilt
 * screen uses) — two independent column stacks side by side, used only by Profit & Loss
 * (EXPENDITURE | INCOME) and Balance Sheet (LIABILITIES | ASSETS). Each side is a plain list of
 * pre-built lines (header / detail / total / grand) the backend report lays out itself — these
 * reports mix group subtotals, a carried-down Gross figure and a final plug line in an order no
 * generic grouped-table engine produces, so, unlike every other rebuilt report, there is no
 * captured STP_REPORT layout or jcGrid column set behind them.
 */
/**
 * Search in a shown report: an account line shows when its name (or amount) has the text; a group heading /
 * total shows when one of its accounts does; grand lines always show. Lines are hidden, not removed, so the
 * keyboard selection keeps its place.
 */
function matcher(lines, query) {
  const q = String(query || '').trim().toUpperCase();
  if (!q) return () => true;
  const hit = (l) => `${l.label ?? ''} ${l.value ?? ''} ${l.liab ?? ''} ${l.asset ?? ''}`.toUpperCase().includes(q);
  const groups = new Set(lines.filter((l) => l.type === 'detail' && hit(l)).map((l) => l.group).filter(Boolean));
  return (l) => {
    if (l.type === 'grand') return true;
    if (l.type === 'detail') return hit(l);
    return groups.has(l.group || l.label);
  };
}

function SearchBar({ inputRef, value, onChange, onDone, count }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 10px', background: value ? '#fff7d6' : '#fff', borderBottom: '1px solid #cbd5e1', fontSize: 12 }}>
      <span aria-hidden>🔍</span>
      <input
        ref={inputRef}
        type="text"
        aria-label="Search report"
        data-enter-nav="off"
        placeholder="Search account / amount… (just start typing)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) { e.preventDefault(); e.stopPropagation(); onChange(''); }
          else if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); onDone(); }
        }}
        style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent' }}
      />
      {value && <span style={{ color: '#475569' }}>{count} found · Esc clears</span>}
    </div>
  );
}

function SideTable({ side, sideKey, selected, onSelect, onOpenLedger, collapsedGroups, onToggleGroup, shows = () => true }) {
  return (
    <table className="jsmg-side-table">
      <thead>
        <tr>
          <th>{side.title}</th>
          <th className="is-num">RS</th>
        </tr>
      </thead>
      <tbody>
        {side.lines.map((l, i) => {
          const groupName = l.group || (l.type === 'header' ? l.label : '');
          const isGroupCollapsed = groupName && collapsedGroups.has(groupName);

          // If group is collapsed, hide detail and subtotal rows
          if (isGroupCollapsed && (l.type === 'detail' || l.type === 'total')) {
            return null;
          }
          if (!shows(l)) return null;

          const isHeader = l.type === 'header';
          const isClickable = (l.type === 'detail' && (l.ledgerId || l.label)) || isHeader;
          const isSelected = selected.side === sideKey && selected.index === i;
          const showHeaderTotal = isHeader && isGroupCollapsed && l.value !== undefined && l.value !== null;

          return (
            <tr
              key={i}
              className={`${l.type}${isClickable ? ' clickable' : ''}${isSelected ? ' is-selected' : ''}`}
              onClick={() => {
                onSelect(sideKey, i);
                if (isHeader && onToggleGroup) {
                  onToggleGroup(groupName);
                } else if (l.type === 'detail' && onOpenLedger) {
                  onOpenLedger({ ledgerId: l.ledgerId, name: l.label });
                }
              }}
              title={
                isHeader
                  ? `${isGroupCollapsed ? 'Expand' : 'Collapse'} group ${l.label} (Click/Enter)`
                  : isClickable
                  ? `Click to view Ledger for ${l.label} (Enter)`
                  : undefined
              }
              style={isHeader ? { cursor: 'pointer', userSelect: 'none' } : undefined}
            >
              <td>
                {isHeader ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                    <span style={{ fontSize: 11, color: '#2563eb' }}>{isGroupCollapsed ? '▶' : '▼'}</span>
                    {l.label}
                    {l.count > 0 && <span style={{ fontSize: 11, fontWeight: 'normal', color: '#64748b' }}>({l.count})</span>}
                  </span>
                ) : (
                  l.label
                )}
              </td>
              <td className="is-num">
                {showHeaderTotal
                  ? formatNumber(l.value, 2)
                  : l.value === undefined || l.value === null
                  ? ''
                  : formatNumber(l.value, 2)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function TwoColumnView({ result, companyName, onClose, onOpenLedger }) {
  const { left, right, title, period } = result || {};
  if (!left || !right) return null;
  const { text, index } = accel('E&xit');
  const rootRef = useRef(null);

  // Collect all group names from headers
  const allGroups = useRef(new Set());
  useEffect(() => {
    const s = new Set();
    [...(left?.lines || []), ...(right?.lines || [])].forEach((l) => {
      if (l.type === 'header' && l.label) s.add(l.label);
    });
    allGroups.current = s;
  }, [left, right]);

  const [collapsedGroups, setCollapsedGroups] = useState(new Set());
  const [query, setQuery] = useState('');
  const searchRef = useRef(null);
  const showLeft = matcher(left.lines || [], query);
  const showRight = matcher(right.lines || [], query);
  const found = query ? [...(left.lines || []), ...(right.lines || [])].filter((l) => l.type === 'detail' && (showLeft(l) || showRight(l))).length : 0;

  const toggleGroup = (grp) => {
    if (!grp) return;
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(grp)) next.delete(grp);
      else next.add(grp);
      return next;
    });
  };

  const collapseAll = () => {
    setCollapsedGroups(new Set(allGroups.current));
  };

  const expandAll = () => {
    setCollapsedGroups(new Set());
  };

  const firstVisibleIdx = (s) => {
    const lines = s?.lines || [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.type === 'header' || l.type === 'detail') return i;
    }
    return 0;
  };

  const [selected, setSelected] = useState({
    side: 'left',
    index: firstVisibleIdx(left),
  });

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  useEffect(() => {
    rootRef.current?.querySelector('tr.is-selected')?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  const curSide = selected.side === 'left' ? left : right;
  const curLines = curSide?.lines || [];
  const curLine = curLines[selected.index];

  const handleSelect = (side, index) => {
    setSelected({ side, index });
  };

  // a new search puts the cursor on the first account found
  useEffect(() => {
    if (!query) return;
    for (const [key, s, shows] of [['left', left, showLeft], ['right', right, showRight]]) {
      const i = (s.lines || []).findIndex((l) => l.type === 'detail' && shows(l));
      if (i >= 0) { setSelected({ side: key, index: i }); return; }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const isLineVisible = (l) => {
    if (!l) return false;
    if (!(curSide === left ? showLeft : showRight)(l)) return false;
    const groupName = l.group || (l.type === 'header' ? l.label : '');
    if (groupName && collapsedGroups.has(groupName) && (l.type === 'detail' || l.type === 'total')) {
      return false;
    }
    return true;
  };

  const onKey = (e) => {
    if (e.target === searchRef.current) return;
    // typing on the report = searching it
    if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      setQuery((s) => s + e.key);
      searchRef.current?.focus();
      return;
    }
    if (e.key === 'Escape' && query) {
      e.preventDefault();
      setQuery('');
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose?.();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      for (let i = selected.index + 1; i < curLines.length; i++) {
        const l = curLines[i];
        if (isLineVisible(l) && (l.type === 'detail' || l.type === 'header')) {
          setSelected((prev) => ({ ...prev, index: i }));
          return;
        }
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      for (let i = selected.index - 1; i >= 0; i--) {
        const l = curLines[i];
        if (isLineVisible(l) && (l.type === 'detail' || l.type === 'header')) {
          setSelected((prev) => ({ ...prev, index: i }));
          return;
        }
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      if (selected.side === 'right') {
        e.preventDefault();
        const otherIdx = Math.min(selected.index, (left.lines || []).length - 1);
        setSelected({ side: 'left', index: Math.max(0, otherIdx) });
      }
      return;
    }

    if (e.key === 'ArrowRight') {
      if (selected.side === 'left') {
        e.preventDefault();
        const otherIdx = Math.min(selected.index, (right.lines || []).length - 1);
        setSelected({ side: 'right', index: Math.max(0, otherIdx) });
      }
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      if (curLine) {
        if (curLine.type === 'header') {
          e.preventDefault();
          toggleGroup(curLine.label || curLine.group);
        } else if (curLine.type === 'detail' && onOpenLedger) {
          e.preventDefault();
          onOpenLedger({ ledgerId: curLine.ledgerId, name: curLine.label });
        }
      }
      return;
    }
  };

  const onKeyRef = useRef(null);
  onKeyRef.current = onKey;

  useEffect(() => {
    const handler = (e) => {
      const root = rootRef.current;
      if (!root || root.contains(e.target)) return;
      const tag = (e.target?.tagName || '').toUpperCase();
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      const myDialog = root.closest('[role="dialog"], .erp-windowed-modal');
      const allDialogs = Array.from(document.querySelectorAll('[role="dialog"], .erp-windowed-modal'));
      if (myDialog && allDialogs.length && allDialogs[allDialogs.length - 1] !== myDialog) return;
      if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape'].includes(e.key)) {
        onKeyRef.current?.(e);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <div
      ref={rootRef}
      className="jsmg-window"
      tabIndex={0}
      onKeyDown={onKey}
      style={{ outline: 'none', display: 'flex', flexDirection: 'column', height: '100%' }}
    >
      <div className="jsmg-print-head" style={{ position: 'relative' }}>
        <div className="jsmg-print-company">{companyName}</div>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
        <div>{period}</div>

        <div style={{ position: 'absolute', right: 12, top: 8, display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="jsmg-button"
            style={{ padding: '3px 8px', height: 'auto', fontSize: 11, background: collapsedGroups.size > 0 ? '#dbeafe' : '#f1f5f9' }}
            onClick={collapsedGroups.size === allGroups.current.size ? expandAll : collapseAll}
          >
            {collapsedGroups.size === allGroups.current.size ? '📂 Detailed View' : '📁 Group-Wise (Condensed)'}
          </button>
        </div>
      </div>
      <SearchBar inputRef={searchRef} value={query} onChange={setQuery} onDone={() => rootRef.current?.focus()} count={found} />
      <div className="jsmg-two-col" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <SideTable
          side={left}
          sideKey="left"
          selected={selected}
          onSelect={handleSelect}
          onOpenLedger={onOpenLedger}
          collapsedGroups={collapsedGroups}
          onToggleGroup={toggleGroup}
          shows={showLeft}
        />
        <SideTable
          side={right}
          sideKey="right"
          selected={selected}
          onSelect={handleSelect}
          onOpenLedger={onOpenLedger}
          collapsedGroups={collapsedGroups}
          onToggleGroup={toggleGroup}
          shows={showRight}
        />
      </div>
      <div
        className="jsmg-bar"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 10px',
          background: '#f1f5f9',
          borderTop: '1px solid #cbd5e1',
          fontSize: 12,
        }}
      >
        <div style={{ color: '#475569', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          <span>💡 <strong>Click / Enter</strong> on Account → Zoom Ledger | on Group → Expand/Collapse</span>
          <span><strong>↑ / ↓</strong> Navigate</span>
          <span><strong>← / →</strong> Switch Side</span>
          <span><strong>Esc</strong> Exit</span>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="jsmg-button"
            style={{ padding: '2px 8px', height: 26, fontSize: 11 }}
            onClick={collapseAll}
          >
            Collapse All Groups
          </button>
          <button
            type="button"
            className="jsmg-button"
            style={{ padding: '2px 8px', height: 26, fontSize: 11 }}
            onClick={expandAll}
          >
            Expand All
          </button>
          <button
            type="button"
            className="jsmg-button"
            style={{ width: 78, height: 26, position: 'static' }}
            onClick={onClose}
          >
            {text.slice(0, index)}<u>{text[index]}</u>{text.slice(index + 1)}
          </button>
        </div>
      </div>
    </div>
  );
}

/** JSM's single-side Balance Sheet (A_Class_BalanceSheet_SingleSideReport): ACCOUNT NAME | LIABILITIES | ASSETS. */
function SingleSideView({ result, companyName, onClose, onOpenLedger }) {
  const { single, title, period } = result;
  const lines = single.lines || [];
  const rootRef = useRef(null);
  const [query, setQuery] = useState('');
  const searchRef = useRef(null);
  const shows = matcher(lines, query);
  const pickable = (l) => l && (l.type === 'detail' || l.type === 'header') && shows(l);
  const [sel, setSel] = useState(() => Math.max(0, lines.findIndex(pickable)));
  useEffect(() => { rootRef.current?.focus(); }, []);
  useEffect(() => {
    if (!query) return;
    const i = lines.findIndex((l) => l.type === 'detail' && shows(l));
    if (i >= 0) setSel(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  const found = query ? lines.filter((l) => l.type === 'detail' && shows(l)).length : 0;
  useEffect(() => {
    rootRef.current?.querySelector('tr.is-selected')?.scrollIntoView?.({ block: 'nearest' });
  }, [sel]);
  const { text, index } = accel('E&xit');
  const step = (dir) => {
    for (let i = sel + dir; i >= 0 && i < lines.length; i += dir) {
      if (pickable(lines[i])) { setSel(i); return; }
    }
  };
  const open = (l) => { if (l?.type === 'detail' && onOpenLedger) onOpenLedger({ ledgerId: l.ledgerId, name: l.label }); };
  const amt = (v, l) => (l.type === 'header' ? '' : formatNumber(v || 0, 2));
  const singleOnKey = (e) => {
    if (e.target === searchRef.current) return;
    if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault(); setQuery((s) => s + e.key); searchRef.current?.focus(); return;
    }
    if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); return; }
    if (e.key === 'Escape') { e.preventDefault(); onClose?.(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); open(lines[sel]); }
  };
  const singleOnKeyRef = useRef(null);
  singleOnKeyRef.current = singleOnKey;
  useEffect(() => {
    const handler = (e) => {
      const root = rootRef.current;
      if (!root || root.contains(e.target)) return;
      const tag = (e.target?.tagName || '').toUpperCase();
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      const myDialog = root.closest('[role="dialog"], .erp-windowed-modal');
      const allDialogs = Array.from(document.querySelectorAll('[role="dialog"], .erp-windowed-modal'));
      if (myDialog && allDialogs.length && allDialogs[allDialogs.length - 1] !== myDialog) return;
      if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key)) {
        singleOnKeyRef.current?.(e);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <div
      ref={rootRef}
      className="jsmg-window"
      tabIndex={0}
      style={{ outline: 'none', display: 'flex', flexDirection: 'column', height: '100%' }}
      onKeyDown={singleOnKey}
    >
      <div className="jsmg-print-head">
        <div className="jsmg-print-company">{companyName}</div>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
        <div>{period}</div>
      </div>
      <SearchBar inputRef={searchRef} value={query} onChange={setQuery} onDone={() => rootRef.current?.focus()} count={found} />
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <table className="jsmg-side-table" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th>{single.columns?.[0] || 'ACCOUNT NAME'}</th>
              <th className="is-num">{single.columns?.[1] || 'LIABILITIES'}</th>
              <th className="is-num">{single.columns?.[2] || 'ASSETS'}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (!shows(l) ? null : (
              <tr
                key={i}
                className={`${l.type}${l.type === 'detail' ? ' clickable' : ''}${i === sel ? ' is-selected' : ''}`}
                onClick={() => { setSel(i); open(l); }}
              >
                <td style={l.type === 'header' || l.type === 'grand' ? { fontWeight: 700 } : undefined}>{l.label}</td>
                <td className="is-num">{amt(l.liab, l)}</td>
                <td className="is-num">{amt(l.asset, l)}</td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
      <div className="jsmg-bar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 10px', background: '#f1f5f9', borderTop: '1px solid #cbd5e1', fontSize: 12 }}>
        <span style={{ color: '#475569' }}><strong>↑ / ↓</strong> Navigate · <strong>Enter</strong> Zoom Ledger · <strong>Esc</strong> Exit</span>
        <button type="button" className="jsmg-button" style={{ width: 78, height: 26, position: 'static' }} onClick={onClose}>
          {text.slice(0, index)}<u>{text[index]}</u>{text.slice(index + 1)}
        </button>
      </div>
    </div>
  );
}

export default function JsmGridReportsTwoColumn(props) {
  return props.result?.single ? <SingleSideView {...props} /> : <TwoColumnView {...props} />;
}
