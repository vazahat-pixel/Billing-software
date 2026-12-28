import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { purchaseSerial } from '../../utils/purchaseToSale';

/** Several purchases carry the typed number (one serial per book): pick one with the arrows and Enter. */
export default function PurchasePickModal({ list, onPick, onClose, overlayZ = 10080 }) {
  const [active, setActive] = useState(0);
  const open = Array.isArray(list) && list.length > 0;

  useEffect(() => { setActive(0); }, [list]);

  useEffect(() => {
    if (!open) return undefined;
    // capture phase: ahead of the bill window's own Enter / Esc / arrow keys
    const onKey = (e) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step && e.key !== 'Enter' && e.key !== 'Escape' && e.key !== 'Tab') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (step) setActive((i) => (i + step + list.length) % list.length);
      else if (e.key === 'Enter') onPick(list[active]);
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, list, active, onPick, onClose]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center p-4 bg-black/45" style={{ zIndex: overlayZ }} data-erp-dialog data-purchase-pick role="dialog" aria-label="Select Purchase" onClick={onClose}>
      <div className="w-full max-w-2xl bg-[#ece9d8] shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="bg-[#6b8299] px-3 py-1.5 text-center text-[13px] font-bold text-[#ffff99]">Select Purchase</div>
        <div className="p-1 bg-white max-h-[320px] overflow-y-auto">
          <table className="w-full text-left text-xs text-gray-900 border-collapse select-none">
            <thead>
              <tr className="bg-[#f0f0f0] border-b border-gray-300">
                {['SrNo', 'Book', 'Supplier', 'Supp. Bill', 'Date'].map((h) => <th key={h} className="px-2 py-1 font-bold">{h}</th>)}
                <th className="px-2 py-1 font-bold text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p, i) => (
                <tr
                  key={p._id || p.id}
                  ref={(el) => { if (el && i === active) el.scrollIntoView({ block: 'nearest' }); }}
                  className={`cursor-pointer ${i === active ? 'bg-[#0078d7] text-white font-bold' : 'hover:bg-blue-50'}`}
                  onClick={() => onPick(p)}
                >
                  <td className="px-2 py-1">{purchaseSerial(p) || p.invoiceNo}</td>
                  <td className="px-2 py-1">{p.bookId || ''}</td>
                  <td className="px-2 py-1">{p.supplierId?.name || p.supplierName || ''}</td>
                  <td className="px-2 py-1">{p.supplierInvoiceNo || ''}</td>
                  <td className="px-2 py-1 whitespace-nowrap">{p.date ? String(p.date).slice(0, 10).split('-').reverse().join('/') : ''}</td>
                  <td className="px-2 py-1 text-right font-mono">{Number(p.netAmount || 0).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-1.5 text-[11px] text-gray-700">↑ / ↓ select · Enter = fill the sale bill · Esc = back</div>
      </div>
    </div>,
    document.body
  );
}
