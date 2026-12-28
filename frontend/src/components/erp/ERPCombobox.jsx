import React, {
  useState, useRef, useEffect, useMemo, useCallback, useId,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Plus } from 'lucide-react';
import { highlightMatch } from '../../utils/highlightMatch';
import { getRecent, pushRecent } from '../../hooks/useRecentSelections';
import { focusNextField, focusPrevField } from '../../utils/formEnterNavigation';

/**
 * Enterprise searchable combobox — replaces native <select> in billing forms.
 * Keyboard: ↑↓ navigate, Enter select, Escape close, Tab exit.
 */
export default function ERPCombobox({
  value,
  onChange,
  options = [],
  placeholder = 'Search…',
  disabled = false,
  readOnly = false,
  error = null,
  className = '',
  inputClassName = '',
  recentKey = null,
  onCreateNew = null,
  createLabel = 'Record',
  onSearch = null,
  debounceMs = 180,
  emptyMessage = 'No matches',
  allowClear = false,
  openOnEnter = false,
  mustFill = false, // a box that cannot stay blank (bill line item): a blank Enter opens the list instead of moving on
  autoFocusNext = true,
  // a box that may stay blank: nothing is highlighted until the user types or uses the arrows, so Enter just moves on
  optional = false,
  onEnterEmpty = null, // with optional: what a blank Enter does instead of going to the next box
  tabIndex,
  onKeyDown: onKeyDownProp = null,
  id: inputIdProp,
  'data-enter-nav': enterNav,
  'data-enter-skip': enterSkip,
  'data-enter-order': enterOrder,
  'data-autofocus': autoFocusProp,
}) {
  const autoId = useId();
  const inputId = inputIdProp || autoId;
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [dropdownStyle, setDropdownStyle] = useState({});
  const debounceRef = useRef(null);
  const [serverOptions, setServerOptions] = useState(null);

  const selected = useMemo(
    () => options.find((o) => String(o.value) === String(value)),
    [options, value]
  );

  const recentIds = useMemo(
    () => (recentKey ? getRecent(recentKey) : []),
    [recentKey, open, options.length]
  );

  const filtered = useMemo(() => {
    const base = serverOptions ?? options;
    const q = query.trim().toLowerCase();
    let list = base;
    if (q && !onSearch) {
      list = base.filter(
        (o) =>
          String(o.label || '').toLowerCase().includes(q) ||
          String(o.meta || '').toLowerCase().includes(q) ||
          String(o.code || '').toLowerCase().includes(q)
      );
    }
    if (recentKey && !q && recentIds.length) {
      const recentSet = new Set(recentIds);
      const recentOpts = recentIds
        .map((id) => list.find((o) => String(o.value) === id))
        .filter(Boolean);
      const rest = list.filter((o) => !recentSet.has(String(o.value)));
      return [...recentOpts, ...rest];
    }
    return list;
  }, [options, serverOptions, query, onSearch, recentKey, recentIds]);

  const showCreate =
    onCreateNew &&
    query.trim() &&
    !filtered.some((o) => String(o.label).toLowerCase() === query.trim().toLowerCase());

  const listCount = filtered.length + (showCreate ? 1 : 0);

  const updatePosition = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    // wide enough for a full item / party name next to its HSN and stock badge (a narrow grid cell cut names off)
    const width = Math.min(Math.max(rect.width, 420), window.innerWidth - 16);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(96, Math.min(280, openUp ? spaceAbove : spaceBelow));
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setDropdownStyle({
      position: 'fixed',
      top: openUp ? undefined : rect.bottom + 2,
      bottom: openUp ? window.innerHeight - rect.top + 2 : undefined,
      left,
      width,
      maxHeight,
      zIndex: 10050,
    });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    updatePosition();
    const onScroll = () => updatePosition();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => {
      if (rootRef.current?.contains(e.target)) return;
      if (listRef.current?.contains(e.target)) return;
      setOpen(false);
      setQuery('');
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (!onSearch || !open) return undefined;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const result = await onSearch(query.trim());
        if (Array.isArray(result)) setServerOptions(result);
      } catch {
        setServerOptions(null);
      }
    }, debounceMs);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, onSearch, debounceMs, open]);

  const idxOnOpen = () => {
    const i = filtered.findIndex((o) => String(o.value) === String(value));
    return i >= 0 ? i : (optional ? -1 : 0);
  };

  const selectOption = (opt) => {
    if (!opt || disabled || readOnly) return;
    if (recentKey) pushRecent(recentKey, opt.value);
    onChange?.(opt.value, opt);
    setOpen(false);
    setQuery('');
    setActiveIdx(0);
    if (autoFocusNext !== false) {
      requestAnimationFrame(() => {
        if (inputRef.current) {
          focusNextField(inputRef.current);
        }
      });
    }
  };

  const handleInputKeyDown = (e) => {
    if (disabled || readOnly) return;
    if (onKeyDownProp && (!open || (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp'))) {
      onKeyDownProp(e);
      if (e.defaultPrevented) return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        const currentIdx = filtered.findIndex((o) => String(o.value) === String(value));
        setActiveIdx(currentIdx >= 0 ? Math.min(currentIdx + 1, listCount - 1) : 0);
        return;
      }
      setActiveIdx((i) => Math.min(i + 1, listCount - 1));
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        const currentIdx = filtered.findIndex((o) => String(o.value) === String(value));
        setActiveIdx(currentIdx >= 0 ? Math.max(currentIdx - 1, 0) : 0);
        return;
      }
      setActiveIdx((i) => Math.max(i - 1, 0));
      return;
    }

    // Left at the start of the box (nothing typed, or all of it selected) goes back to the previous cell
    // even while the list is open — JSM's grid behaviour. With the list open, the global arrow keys skip
    // this box, so without this the cursor could not get back out to the left.
    if (e.key === 'ArrowLeft' && open && !e.shiftKey) {
      const el = e.target;
      const len = String(el.value ?? '').length;
      const atStart = !query || (el.selectionStart === 0 && (el.selectionEnd === 0 || el.selectionEnd === len));
      if (atStart) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setQuery('');
        focusPrevField(el);
        return;
      }
    }

    if (e.key === 'Escape') {
      // list already closed: let Esc reach the window (cancel / close), as everywhere else
      if (!open) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setQuery('');
      return;
    }

    if (e.key === 'Enter') {
      if (mustFill && !open && !value) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
        setQuery('');
        return;
      }
      if (!open && openOnEnter) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
        setQuery('');
        setActiveIdx(idxOnOpen());
        return;
      }
      if (open && optional && activeIdx < 0) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setQuery('');
        if (onEnterEmpty) onEnterEmpty(e.target);
        else focusNextField(e.target);
        return;
      }
      if (open && listCount > 0) {
        e.preventDefault();
        e.stopPropagation();
        if (showCreate && activeIdx === filtered.length) {
          onCreateNew(query.trim());
          setOpen(false);
          setQuery('');
          return;
        }
        const opt = filtered[activeIdx];
        if (opt) selectOption(opt);
        return;
      }
      if (open && showCreate && query.trim()) {
        e.preventDefault();
        e.stopPropagation();
        onCreateNew(query.trim());
        setOpen(false);
        setQuery('');
        return;
      }
      // empty list and nothing typed (e.g. an optional box with no entries yet): move on instead of sticking
      if (open && listCount === 0 && !query.trim()) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        focusNextField(e.target);
        return;
      }
      /* closed: let global Enter-nav or custom onKeyDown move to next field */
      if (!open && onKeyDownProp) {
        onKeyDownProp(e);
      }
    }

    if (e.key === 'Tab') {
      setOpen(false);
      setQuery('');
    }
  };

  useEffect(() => {
    if (!open || !listRef.current) return;
    const row = listRef.current.querySelector(`[data-idx="${activeIdx}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, open]);

  const displayValue = open
    ? query
    : (selected?.label || (typeof value === 'string' && value ? value : ''));

  const dropdown = open && !disabled && !readOnly ? createPortal(
    <div
      ref={listRef}
      className="erp-combobox-dropdown"
      style={dropdownStyle}
      role="listbox"
      onMouseDown={(ev) => ev.preventDefault()} // scrolling the list must not take the cursor out of the box
    >
      {filtered.length === 0 && !showCreate ? (
        <div className="erp-combobox-empty">{emptyMessage}</div>
      ) : (
        filtered.map((opt, idx) => {
          const isRecent = recentKey && recentIds.includes(String(opt.value)) && !query.trim();
          return (
            <div
              key={String(opt.value)}
              data-idx={idx}
              role="option"
              aria-selected={idx === activeIdx}
              className={`erp-combobox-option ${idx === activeIdx ? 'active' : ''} ${String(opt.value) === String(value) ? 'selected' : ''}`}
              onMouseEnter={() => { if (!optional) setActiveIdx(idx); }}
              onMouseDown={(ev) => {
                ev.preventDefault();
                selectOption(opt);
              }}
            >
              <span className="erp-combobox-option-label">
                {highlightMatch(opt.label, query).map((p, i) =>
                  p.match ? (
                    <mark key={i} className="erp-combobox-highlight">{p.text}</mark>
                  ) : (
                    <span key={i}>{p.text}</span>
                  )
                )}
              </span>
              {opt.meta ? <span className="erp-combobox-option-meta">{opt.meta}</span> : null}
              {opt.badge ? (
                <span className={`erp-combobox-option-badge erp-combobox-option-badge--${opt.badge.tone || 'default'}`}>
                  {opt.badge.text}
                </span>
              ) : null}
              {isRecent && idx < recentIds.length ? (
                <span className="erp-combobox-recent-badge">Recent</span>
              ) : null}
            </div>
          );
        })
      )}
      {showCreate ? (
        <div
          data-idx={filtered.length}
          role="option"
          className={`erp-combobox-option erp-combobox-create ${activeIdx === filtered.length ? 'active' : ''}`}
          onMouseEnter={() => setActiveIdx(filtered.length)}
          onMouseDown={(ev) => {
            ev.preventDefault();
            onCreateNew(query.trim());
            setOpen(false);
            setQuery('');
          }}
        >
          <Plus size={14} />
          <span>Create {createLabel}: &quot;{query.trim()}&quot;</span>
        </div>
      ) : null}
    </div>,
    document.body
  ) : null;

  return (
    <div
      ref={rootRef}
      className={`erp-combobox ${error ? 'erp-combobox--error' : ''} ${disabled ? 'erp-combobox--disabled' : ''} ${className}`}
      data-enter-skip={open ? 'true' : (enterSkip || undefined)}
    >
      <div className="erp-combobox-control">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          className={`erp-combobox-input classic-erp-input ${inputClassName}`}
          value={displayValue}
          placeholder={selected ? selected.label : placeholder}
          disabled={disabled}
          readOnly={readOnly}
          tabIndex={tabIndex ?? (enterSkip === 'true' || enterSkip === true ? -1 : undefined)}
          autoComplete="off"
          data-erp-combobox-input="true"
          data-enter-nav={enterNav}
          data-enter-skip={enterSkip || undefined}
          data-enter-order={enterOrder || undefined}
          data-must-fill={mustFill && !value ? 'true' : undefined}
          data-autofocus={autoFocusProp}
          aria-expanded={open}
          aria-autocomplete="list"
          onFocus={() => {
            if (!disabled && !readOnly) {
              setOpen(true);
              setQuery('');
              setActiveIdx(idxOnOpen());
            }
          }}
          onBlur={() => {
            // the cursor left this box by any route (Enter, a jump from code, a click): its list goes with it
            setOpen(false);
            setQuery('');
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIdx(optional && !e.target.value ? -1 : 0);
            if (!e.target.value && allowClear) onChange?.('', null);
          }}
          onKeyDown={handleInputKeyDown}
        />
        <button
          type="button"
          tabIndex={-1}
          className="erp-combobox-chevron"
          disabled={disabled || readOnly}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => {
            if (disabled || readOnly) return;
            setOpen((o) => !o);
            inputRef.current?.focus();
          }}
        >
          <ChevronDown size={14} className={open ? 'rotate-180' : ''} />
        </button>
      </div>
      {error ? <span className="erp-combobox-error">{error}</span> : null}
      {dropdown}
    </div>
  );
}
