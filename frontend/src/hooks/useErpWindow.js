import { useCallback, useEffect, useRef, useState } from 'react';
import useWindowDockStore, { yieldOtherWindows } from '../store/useWindowDockStore';

// Header (company row + menu bar). The quick toolbar now sits in a left sidebar of width --erp-rail-w.
const TOP_CHROME = 66;
const railWidth = () => {
  if (typeof window === 'undefined') return 0;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--erp-rail-w'));
  return Number.isFinite(v) ? v : 0;
};
const MIN_W = 320;
const MIN_H = 240;
let windowZ = 1200;

/** Next stacking level. Stays under the app header (z-4000) and the keyboard bar. */
export function allocateWindowZ() {
  windowZ += 1;
  if (windowZ >= 3900) windowZ = 1300;
  return windowZ;
}

/** Pull one ERP window above the others (ledger line → bill). */
export function focusErpWindow(windowId) {
  if (typeof window === 'undefined' || !windowId) return;
  window.dispatchEvent(new CustomEvent('erp-window-focus', { detail: { id: windowId } }));
}

/** Step a window into the dock so the document just opened is the one on screen. */
export function minimizeErpWindow(windowId) {
  if (typeof window === 'undefined' || !windowId) return;
  window.dispatchEvent(new CustomEvent('erp-window-minimize', { detail: { id: windowId } }));
}

const floatingSize = (initialSize) => {
  if (typeof window === 'undefined') return { w: initialSize?.w || 1100, h: initialSize?.h || 640 };
  const work = window.innerWidth - railWidth();
  const maxW = Math.max(320, work - 24);
  const maxH = Math.max(280, window.innerHeight - TOP_CHROME - 28);
  if (initialSize?.w && initialSize?.h) {
    return { w: Math.min(maxW, initialSize.w), h: Math.min(maxH, initialSize.h) };
  }
  // Bill windows grow with the screen (the Sales/Purchase grids need ~1500px) instead of sitting at a
  // fixed 1180x660 in the middle of a big monitor; small screens keep the old size.
  return {
    w: Math.min(maxW, Math.max(1180, Math.round(work * 0.92))),
    h: Math.min(maxH, Math.max(660, Math.min(820, maxH))),
  };
};

const floatingPos = (box) => {
  if (typeof window === 'undefined') return { x: 24, y: TOP_CHROME };
  const rail = railWidth();
  return {
    x: Math.max(rail + 8, Math.round(rail + (window.innerWidth - rail - box.w) / 2)),
    y: TOP_CHROME,
  };
};

/**
 * ERP bill window: maximized | normal (floating) | minimized (global dock tray).
 * @param {boolean} isOpen
 * @param {{ id?: string, title?: string, onClose?: () => void }} options
 */
export default function useErpWindow(isOpen, options = {}) {
  const { id = 'window', title = 'Window', onClose, defaultMode = 'normal', initialSize } = options;
  const [mode, setMode] = useState(defaultMode);
  const [z, setZ] = useState(1200);
  const [box, setBox] = useState(() => floatingSize(initialSize));
  const [pos, setPos] = useState(() => floatingPos(floatingSize(initialSize)));
  // The real initialSize often arrives a tick after the window mounts (the form blueprint loads
  // async), so keep the latest in a ref and re-fit to it below. userSizedRef stops that re-fit
  // once the operator has dragged the window to their own size.
  const initialSizeRef = useRef(initialSize);
  initialSizeRef.current = initialSize;
  const userSizedRef = useRef(false);
  const resizing = useRef(null);
  const dragging = useRef(null);
  const onCloseRef = useRef(onClose);
  const titleRef = useRef(title);
  onCloseRef.current = onClose;
  titleRef.current = title;

  const raise = useCallback(() => {
    setZ((current) => {
      if (current === windowZ && current > 1200) return current;
      windowZ += 1;
      return windowZ;
    });
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setZ(1200);
      return;
    }
    setZ(allocateWindowZ());
  }, [isOpen]);

  useEffect(() => {
    const onFocus = (e) => {
      if (e.detail?.id === id) {
        setMode((m) => (m === 'minimized' ? (defaultMode === 'maximized' ? 'maximized' : 'normal') : m));
        raise();
        setTimeout(() => {
          const el = document.querySelector(`[data-erp-window-id="${id}"]`) || document.getElementById(`window-${id}`);
          if (el) {
            // a report grid marks itself: coming back to it lands on the grid, not on its first button
            const focusable = el.querySelector('[data-window-focus]') || el.querySelector('input:not([disabled]), button:not([disabled]), [tabindex="0"], table');
            if (focusable) focusable.focus();
            else el.focus?.();
          }
        }, 50);
      }
    };
    const onMin = (e) => {
      if (e.detail?.id === id && isOpen) setMode('minimized');
    };
    window.addEventListener('erp-window-focus', onFocus);
    window.addEventListener('erp-window-minimize', onMin);
    return () => {
      window.removeEventListener('erp-window-focus', onFocus);
      window.removeEventListener('erp-window-minimize', onMin);
    };
  }, [id, isOpen, raise]);

  useEffect(() => {
    if (!isOpen) {
      setMode(defaultMode);
      // A fresh open should size itself to the form again, not keep a past drag.
      userSizedRef.current = false;
      useWindowDockStore.getState().unregister(id);
    }
  }, [isOpen, id, defaultMode]);

  // The form's own width/height arrive after mount; snap the floating window to them once they do
  // (and whenever they change), unless the operator has already resized it by hand.
  const sizeKey = initialSize?.w && initialSize?.h ? `${initialSize.w}x${initialSize.h}` : '';
  useEffect(() => {
    if (!isOpen || mode !== 'normal' || userSizedRef.current || !sizeKey) return;
    const next = floatingSize(initialSizeRef.current);
    setBox(next);
    setPos(floatingPos(next));
  }, [isOpen, mode, sizeKey]);

  useEffect(() => {
    if (!isOpen || mode !== 'normal') return undefined;
    const fit = () => {
      const next = floatingSize(userSizedRef.current ? undefined : initialSizeRef.current);
      setBox(next);
      setPos(floatingPos(next));
    };
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [isOpen, mode]);
  useEffect(() => {
    if (!isOpen || mode !== 'minimized') {
      useWindowDockStore.getState().unregister(id);
      return undefined;
    }
    useWindowDockStore.getState().register({
      id,
      title: titleRef.current || title || id,
      restore: () => {
        yieldOtherWindows(id);
        raise();
        setMode(defaultMode === 'maximized' ? 'maximized' : 'normal');
      },
      close: () => {
        useWindowDockStore.getState().unregister(id);
        onCloseRef.current?.();
      },
    });
    return () => useWindowDockStore.getState().unregister(id);
  }, [isOpen, mode, id, title, raise, defaultMode]);

  // When another window opens maximized, yield this one to the dock
  const yieldedByRef = useRef(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    const onYield = (e) => {
      if (!isOpen) return;
      if (e.detail?.except === id) return;
      if (modeRef.current === 'maximized') yieldedByRef.current = e.detail?.except || null;
      setMode((m) => (m === 'maximized' ? 'minimized' : m));
    };
    const onClosed = (e) => {
      if (!isOpen || !yieldedByRef.current || e.detail?.id !== yieldedByRef.current) return;
      yieldedByRef.current = null;
      if (modeRef.current !== 'minimized') return;
      raise();
      setMode('maximized');
    };
    window.addEventListener('erp-window-yield', onYield);
    window.addEventListener('erp-window-closed', onClosed);
    return () => {
      window.removeEventListener('erp-window-yield', onYield);
      window.removeEventListener('erp-window-closed', onClosed);
    };
  }, [id, isOpen, raise]);

  // Tell the windows this one pushed aside that it has closed.
  const wasOpenRef = useRef(isOpen);
  useEffect(() => {
    if (wasOpenRef.current && !isOpen) {
      window.dispatchEvent(new CustomEvent('erp-window-closed', { detail: { id } }));
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, id]);
  // Unmounted while open = closed too. Checked a moment later: React's development double-mount unmounts and
  // mounts again at once, and a "closed" sent then pulled the report back over the ledger just opened.
  const aliveRef = useRef(false);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      setTimeout(() => {
        if (!aliveRef.current && wasOpenRef.current) window.dispatchEvent(new CustomEvent('erp-window-closed', { detail: { id } }));
      }, 0);
    };
  }, [id]);

  // Opening maximized claims focus â€” ask others to minimize
  useEffect(() => {
    if (isOpen && mode === 'maximized') {
      yieldOtherWindows(id);
    }
  }, [isOpen, mode, id]);

  const goFloating = useCallback(() => {
    const next = floatingSize(userSizedRef.current ? undefined : initialSizeRef.current);
    setBox(next);
    setPos(floatingPos(next, id));
    setMode('normal');
  }, [id]);

  const minimize = useCallback(() => setMode('minimized'), []);
  const maximize = useCallback(() => {
    yieldOtherWindows(id);
    setMode('maximized');
  }, [id]);
  const restore = useCallback(() => goFloating(), [goFloating]);

  const toggleMax = useCallback(() => {
    setMode((m) => {
      if (m === 'maximized') {
        const next = floatingSize(userSizedRef.current ? undefined : initialSizeRef.current);
        setBox(next);
        setPos(floatingPos(next, id));
        return 'normal';
      }
      yieldOtherWindows(id);
      return 'maximized';
    });
  }, [id]);

  const onResizePointerDown = useCallback(
    (e) => {
      if (mode !== 'normal') return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const startW = box.w;
      const startH = box.h;
      // From here the window keeps the operator's size, not the form's.
      userSizedRef.current = true;
      resizing.current = { startX, startY, startW, startH };

      const onMove = (ev) => {
        if (!resizing.current) return;
        const dw = ev.clientX - resizing.current.startX;
        const dh = ev.clientY - resizing.current.startY;
        setBox({
          w: Math.min(window.innerWidth - 16, Math.max(MIN_W, resizing.current.startW + dw)),
          h: Math.min(window.innerHeight - 16, Math.max(MIN_H, resizing.current.startH + dh)),
        });
      };
      const onUp = () => {
        resizing.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [mode, box.w, box.h]
  );

  const onDragPointerDown = useCallback(
    (e) => {
      if (mode !== 'normal') return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origin = { x: pos.x, y: pos.y };
      dragging.current = { startX, startY, origin };

      const onMove = (ev) => {
        if (!dragging.current) return;
        const dx = ev.clientX - dragging.current.startX;
        const dy = ev.clientY - dragging.current.startY;
        setPos({
          x: Math.min(window.innerWidth - 80, Math.max(0, dragging.current.origin.x + dx)),
          y: Math.min(window.innerHeight - 48, Math.max(0, dragging.current.origin.y + dy)),
        });
      };
      const onUp = () => {
        dragging.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [mode, pos.x, pos.y]
  );

  const onShellPointerDown = useCallback(
    (e) => {
      if (e.target.closest?.('.erp-window-controls, .classic-erp-close-btn')) return;
      raise();
      if (mode !== 'normal') return;
      if (!e.target.closest?.('.classic-erp-header')) return;
      if (e.target.closest?.('button, input, select, textarea, a')) return;
      onDragPointerDown(e);
    },
    [mode, onDragPointerDown, raise]
  );

  const isFloating = mode === 'normal';

  const modalStyle = isFloating
    ? {
        width: box.w,
        height: box.h,
        left: pos.x,
        top: pos.y,
        maxWidth: '98vw',
        maxHeight: '96dvh',
        ['--erp-win-w']: `${box.w}px`,
        ['--erp-win-h']: `${box.h}px`,
        ['--erp-win-x']: `${pos.x}px`,
        ['--erp-win-y']: `${pos.y}px`,
      }
    : undefined;

  const modalClassName =
    mode === 'maximized'
      ? 'erp-bill-window--max flex flex-col'
      : mode === 'normal'
        ? 'erp-bill-window--normal erp-bill-window--floating flex flex-col'
        : 'hidden';

  return {
    mode,
    box,
    pos,
    minimize,
    maximize,
    restore,
    toggleMax,
    onResizePointerDown,
    onDragPointerDown,
    onShellPointerDown,
    modalStyle,
    modalClassName,
    isMinimized: mode === 'minimized',
    isMaximized: mode === 'maximized',
    isFloating,
    inertBackdrop: mode !== 'maximized', // minimized windows must NOT block UI behind them
    windowId: id,
    z,
    focus: raise,
  };
}

