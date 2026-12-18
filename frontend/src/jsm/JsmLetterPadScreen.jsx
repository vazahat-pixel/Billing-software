import React, { useEffect, useMemo, useState } from 'react';
import ErpWindowedModal from '../components/erp/ErpWindowedModal';
import JsmFormDialog from './JsmFormDialog';
import useStore from '../store/useStore';
import { toDisplayDate } from './winforms';
import './jsm.css';

/**
 * JSM: Others Reports › Letter Pad (Rpt_Letter_Pad).
 * Captures Ref No, Date, Party (with live Address 1/2/City fill), Subject, Letter body,
 * and Footer Heading (HD), with Screen preview, Print, and File (.doc) export.
 */
const FORM = 'Rpt_Letter_Pad';

let blueprintPromise;
const loadForms = () => {
  blueprintPromise ||= import('./blueprint/forms.json').then((m) => m.default);
  return blueprintPromise;
};

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export default function JsmLetterPadScreen({ isOpen, onClose, companyName = '', companyAddress = '', companyPhone = '' }) {
  const parties = useStore((s) => s.parties) || [];
  const fetchParties = useStore((s) => s.fetchParties);
  const [forms, setForms] = useState(null);
  const [preview, setPreview] = useState(false);
  const [state, setState] = useState(() => ({
    txt_ref: '',
    txt_date: toDisplayDate(new Date().toISOString().slice(0, 10)),
    txt_acname: '',
    txt_subject: '',
    txt_letter: '',
    txt_header: '',
  }));

  useEffect(() => {
    if (!isOpen) return;
    loadForms().then(setForms);
    if (!parties.length) fetchParties?.();
    setPreview(false);
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const matchedParty = useMemo(() => {
    const q = String(state.txt_acname || '').trim().toLowerCase();
    if (!q) return null;
    return parties.find((p) => String(p.name || '').trim().toLowerCase() === q)
      || parties.find((p) => String(p.name || '').toLowerCase().startsWith(q))
      || null;
  }, [parties, state.txt_acname]);

  const addr1 = matchedParty?.address || '';
  const addr2 = matchedParty?.addressLine2 || matchedParty?.address2 || '';
  const city = matchedParty?.city || matchedParty?.station || matchedParty?.state || '';

  const form = forms?.[FORM];
  if (!isOpen) return null;

  const letterHtml = () => `
    <div style="font-family:Arial,sans-serif;max-width:740px;margin:0 auto;padding:28px;color:#0f172a;line-height:1.55;">
      <div style="text-align:center;border-bottom:2px solid #1e293b;padding-bottom:10px;margin-bottom:18px;">
        <div style="font-size:20px;font-weight:700;letter-spacing:.4px;">${esc(companyName || 'Company Name')}</div>
        ${companyAddress ? `<div style="font-size:12px;color:#334155;margin-top:2px;">${esc(companyAddress)}</div>` : ''}
        ${companyPhone ? `<div style="font-size:11px;color:#475569;">${esc(companyPhone)}</div>` : ''}
        ${state.txt_header ? `<div style="font-size:11px;font-weight:600;color:#1d4ed8;margin-top:4px;">${esc(state.txt_header)}</div>` : ''}
      </div>
      <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:14px;">
        <div><strong>Ref No. :</strong> ${esc(state.txt_ref)}</div>
        <div><strong>Date :</strong> ${esc(state.txt_date)}</div>
      </div>
      <div style="margin-bottom:14px;font-size:13px;">
        <div style="font-weight:700;">To,</div>
        <div style="font-weight:700;">${esc(matchedParty?.name || state.txt_acname || '')}</div>
        ${addr1 ? `<div>${esc(addr1)}</div>` : ''}
        ${addr2 ? `<div>${esc(addr2)}</div>` : ''}
        ${city ? `<div>${esc(city)}</div>` : ''}
      </div>
      ${state.txt_subject ? `<div style="margin:12px 0;font-size:13px;"><strong>Subject :</strong> ${esc(state.txt_subject)}</div>` : ''}
      <div style="margin:16px 0 36px;font-size:13px;white-space:pre-wrap;min-height:160px;">${esc(state.txt_letter || '')}</div>
      <div style="text-align:right;font-size:12px;margin-top:28px;">
        <div>For, <strong>${esc(companyName || '')}</strong></div>
        <div style="margin-top:34px;">Authorised Signatory</div>
      </div>
    </div>
  `;

  const printLetter = () => {
    const w = window.open('', '_blank', 'width=820,height=720');
    if (!w) return;
    w.document.write(`<!doctype html><html><head><title>Letter Pad</title></head><body>${letterHtml()}</body></html>`);
    w.document.close();
    w.focus();
    w.print();
  };

  const downloadFile = () => {
    const blob = new Blob([`<html><head><meta charset="utf-8"></head><body>${letterHtml()}</body></html>`], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Letter_Pad_${(state.txt_ref || 'letter').replace(/[^a-zA-Z0-9_-]/g, '_')}.doc`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onButton = (name) => {
    if (name === 'btn_exit') {
      if (preview) setPreview(false);
      else onClose?.();
      return;
    }
    if (name === 'btn_screen') { setPreview(true); return; }
    if (name === 'btn_print') { printLetter(); return; }
    if (name === 'btn_word') { downloadFile(); }
  };

  return (
    <ErpWindowedModal
      isOpen
      onClose={preview ? () => setPreview(false) : onClose}
      title={form?.title || 'Letter Pad'}
      windowId={`jsm-${FORM}`}
      initialSize={form?.width && form?.height ? { w: Math.max(form.width + 24, 680), h: form.height + 64 } : { w: 690, h: 500 }}
    >
      {({ WindowControls }) => (
        <div className="jsm-window flex flex-col h-full">
          <div className="jsm-titlebar shrink-0">
            <span>{form?.title || 'Letter Pad'}{preview ? ' — Preview' : ''}</span>
            <WindowControls />
          </div>
          {preview ? (
            <div className="flex flex-col flex-1 min-h-0 bg-slate-100">
              <div className="flex items-center gap-2 p-2 bg-white border-b border-slate-300 shrink-0 text-xs">
                <button type="button" className="px-3 py-1 bg-blue-600 text-white rounded font-semibold" onClick={printLetter}>Print</button>
                <button type="button" className="px-3 py-1 bg-emerald-600 text-white rounded font-semibold" onClick={downloadFile}>Download (.doc)</button>
                <button type="button" className="px-3 py-1 bg-slate-200 text-slate-800 rounded font-semibold" onClick={() => setPreview(false)}>Back to Edit</button>
              </div>
              <div className="flex-1 overflow-auto p-4">
                <div className="bg-white shadow border border-slate-300 mx-auto max-w-3xl" dangerouslySetInnerHTML={{ __html: letterHtml() }} />
              </div>
            </div>
          ) : form ? (
            <>
              <datalist id="jsm-letterpad-parties">
                {parties.map((p) => <option key={p._id} value={p.name} />)}
              </datalist>
              <JsmFormDialog
                form={form}
                state={state}
                onChange={setState}
                onButton={onButton}
                overrides={{
                  lbl_address1: { text: matchedParty ? addr1 : 'address1' },
                  lbl_address2: { text: matchedParty ? addr2 : 'address2' },
                  lbl_city: { text: matchedParty ? city : 'city' },
                  txt_acname: { list: 'jsm-letterpad-parties', placeholder: 'Type account / party name…' },
                }}
              />
            </>
          ) : <div style={{ padding: 16 }}>Loading…</div>}
        </div>
      )}
    </ErpWindowedModal>
  );
}
