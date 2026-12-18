import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { allocateWindowZ } from '../../hooks/useErpWindow';

/**
 * @param {boolean} inertBackdrop — restore/floating mode: no dim overlay, clicks pass through to UI behind
 */
const Modal = ({
  isOpen,
  onClose,
  title,
  children,
  className,
  footer,
  bare = false,
  enableEscape = true,
  style,
  inertBackdrop = false,
  overlayZ,
}) => {
  const contentRef = useRef(null);
  const [autoZ, setAutoZ] = useState(1300);
  const isBillWindow = String(className || '').includes('erp-bill-window');
  const isSheet = !isBillWindow && style?.top == null && !inertBackdrop;
  const zIndex = overlayZ ?? autoZ;

  useEffect(() => {
    if (!isOpen || overlayZ != null) return;
    setAutoZ(allocateWindowZ());
  }, [isOpen, overlayZ]);

  useEffect(() => {
    if (!isOpen || !enableEscape || !onClose) return undefined;
    const isTopmost = () => {
      const els = [...document.querySelectorAll('[data-erp-modal-z]')];
      if (!els.length) return true;
      const maxZ = Math.max(...els.map((el) => Number(el.dataset.erpModalZ) || 0));
      if (Number(zIndex) < maxZ) return false;
      const myWrap = contentRef.current?.closest('[data-erp-modal-z]');
      const atMax = els.filter((el) => (Number(el.dataset.erpModalZ) || 0) === maxZ);
      return !myWrap || atMax[atMax.length - 1] === myWrap;
    };
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (e.target.closest('[data-command-palette]')) return;
      if (e.target.closest('.erp-combobox-dropdown')) return;
      // F3 find / after-save popups handle their own Esc; it must not also close the bill.
      if (e.target.closest('[data-erp-top-layer]')) return;
      if (!isTopmost()) return;
      // Floating windows: Esc should not always kill the bill — only when focus inside,
      // or when nothing has focus (e.g. after a save) and this is the topmost window.
      if (inertBackdrop) {
        const root = contentRef.current;
        const active = document.activeElement;
        const nothingFocused = !active || active === document.body;
        if (root && !root.contains(active) && active !== root && !(nothingFocused && isTopmost())) {
          return;
        }
      }
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, enableEscape, inertBackdrop, zIndex]);

  // Keyboard first: a window that opens puts the cursor in its first box (or on its Screen / Ok / Run
  // button when it has no box). Lazy windows render late, so it tries again for a short while.
  useEffect(() => {
    if (!isOpen) return undefined;
    // a floating window takes the cursor only when it is being opened now — not when another window
    // the user is typing in already holds it
    const opener = document.activeElement;
    const openerInOtherWindow = inertBackdrop && opener && opener !== document.body
      && opener.closest?.('[data-erp-dialog]');
    if (openerInOtherWindow) return undefined;
    let tries = 0;
    let t;
    const visible = (el) => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const attempt = () => {
      const root = contentRef.current;
      if (root) {
        const active = document.activeElement;
        if (root.contains(active) && active !== root && !active.hasAttribute('data-erp-window-id')) return;
        // the user already moved somewhere else (another window) meanwhile
        if (tries > 0 && active && active !== document.body && active !== opener && !root.contains(active)) return;
        // bill windows (Sales, Purchase … with an item grid) place their own cursor once the bill is loaded
        if (inertBackdrop && root.querySelector('[data-line-grid]')) return;
        const pick = (sel) => Array.from(root.querySelectorAll(sel)).find(visible);
        const target = pick('[data-autofocus], [autofocus]')
          || pick('input:not([disabled]):not([readonly]):not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([readonly]), [data-erp-combobox-input]')
          || pick('[data-enter-run]:not([disabled]), button.erp-btn-primary:not([disabled])');
        if (target) {
          target.focus();
          return;
        }
        // nothing to type in (yet): keep the cursor in this window, not on the button that opened it
        // (Enter there would open it again); a box that appears later still gets it
        if (tries >= 4 && active !== root && !root.contains(active)) {
          root.setAttribute('tabindex', '-1');
          root.focus({ preventScroll: true });
        }
      }
      tries += 1;
      if (tries < 40) t = setTimeout(attempt, 80); // up to ~3 s for a slow first load
    };
    t = setTimeout(attempt, 40);
    return () => clearTimeout(t);
  }, [isOpen, inertBackdrop]);

  const tree = (
    <AnimatePresence>
      {isOpen && (
        <div
          className={twMerge(
            'fixed inset-0 z-[1200]',
            String(className || '').includes('erp-bill-window--max')
              ? 'overflow-hidden'
              : inertBackdrop || style?.top != null
                ? 'pointer-events-none overflow-hidden'
                : 'z-[1200] flex justify-center overflow-hidden erp-modal-safe'
          )}
          style={{ zIndex }}
          data-erp-modal-z={zIndex}
        >
          {!inertBackdrop && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.1, ease: [0.16, 1, 0.3, 1] }}
              onClick={onClose}
              className={style?.top != null
                ? 'fixed left-0 right-0 bottom-0 top-[52px] bg-slate-900/15 pointer-events-auto'
                : 'fixed inset-0 bg-slate-900/28 backdrop-blur-[2px]'}
            />
          )}

          <motion.div
            initial={{ opacity: 0, scale: 0.992, y: 4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.992, y: 3 }}
            transition={{ duration: 0.12, ease: [0.16, 1, 0.3, 1] }}
            style={style}
            className={twMerge(
              'relative flex flex-col w-full max-h-[calc(100dvh-12px)] overflow-hidden border border-slate-200/80 shadow-[0_20px_50px_rgba(15,23,42,0.12)]',
              inertBackdrop || style?.top != null ? 'pointer-events-auto z-[2000]' : 'z-[1500]',
              isSheet && 'erp-modal-sheet',
              bare
                ? 'max-w-5xl rounded-[var(--radius-card)] bg-[var(--bg-card)]'
                : 'max-w-4xl rounded-2xl bg-[var(--bg-card)]',
              className
            )}
            onClick={(e) => e.stopPropagation()}
            data-erp-dialog
          >
            {!bare && (
              <div className="h-14 shrink-0 flex items-center justify-between px-5 border-b border-[var(--border-subtle)] bg-[var(--bg-card)]">
                <h3 className="text-sm font-bold text-[var(--text-primary)] tracking-wide">{title}</h3>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-8 h-8 flex items-center justify-center rounded-full text-[var(--text-muted)] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            <div ref={contentRef} className="flex-1 min-h-0 h-full overflow-hidden flex flex-col" data-form-enter-nav>
              {children}
            </div>

            {footer && (
              <div className="erp-modal-footer shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  if (typeof document === 'undefined') return tree;
  return createPortal(tree, document.body);
};

export default Modal;
