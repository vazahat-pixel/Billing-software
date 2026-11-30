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
function SideTable({ side, sideKey, selected, onSelect, onOpenLedger, collapsedGroups, onToggleGroup }) {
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

export default function JsmGridReportsTwoColumn({ result, companyName, onClose, onOpenLedger }) {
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

  const curSide = selected.side === 'left' ? left : right;
  const curLines = curSide?.lines || [];
  const curLine = curLines[selected.index];

  const handleSelect = (side, index) => {
    setSelected({ side, index });
  };

  const isLineVisible = (l) => {
    if (!l) return false;
    const groupName = l.group || (l.type === 'header' ? l.label : '');
    if (groupName && collapsedGroups.has(groupName) && (l.type === 'detail' || l.type === 'total')) {
      return false;
    }
    return true;
  };

  const onKey = (e) => {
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
      <div className="jsmg-two-col" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <SideTable
          side={left}
          sideKey="left"
          selected={selected}
          onSelect={handleSelect}
          onOpenLedger={onOpenLedger}
          collapsedGroups={collapsedGroups}
          onToggleGroup={toggleGroup}
        />
        <SideTable
          side={right}
          sideKey="right"
          selected={selected}
          onSelect={handleSelect}
          onOpenLedger={onOpenLedger}
          collapsedGroups={collapsedGroups}
          onToggleGroup={toggleGroup}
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
          <span>💡 <strong>Click / Enter</strong> on Account $\rightarrow$ Zoom Ledger | on Group $\rightarrow$ Expand/Collapse</span>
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
