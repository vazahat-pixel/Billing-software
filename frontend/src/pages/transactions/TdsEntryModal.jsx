import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import useStore from '../../store/useStore';
import { ERPSelect } from '../../components/forms/FormElements';
import { toast } from '../../store/useToastStore';
import { ErpBusyOverlay, SaveButtonLabel } from '../../components/ui/loaders';
import { tdsApi } from '../../api';
import { printReport } from '../../utils/reportPrint';

const todayISO = () => new Date().toISOString().split('T')[0];
const isoOf = (d) => (d ? String(d).slice(0, 10) : '');
const dmy = (d) => { const s = isoOf(d); return s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : ''; };
const money = (n) => Number(n || 0).toFixed(2);

const blank = () => ({
  _id: null, section: '194C', partyId: '', partyName: '', pan: '', taxableAmount: '', rate: '',
  date: todayISO(), refNo: '', narration: '', deductedAmount: '',
});

const fromDoc = (d) => ({
  _id: d._id, section: d.section || '', partyId: String(d.partyId || ''), partyName: d.partyName || '',
  pan: d.pan || '', taxableAmount: d.taxableAmount ?? '', rate: d.rate ?? '', date: isoOf(d.transactionDate),
  refNo: d.refNo || '', narration: d.narration || '', deductedAmount: d.deductedAmount ?? '',
  sralNo: d.jsmSralNo ?? '', spType: d.jsmSpType || '', xxEnt: d.jsmXxEnt ?? '',
});

/**
 * JSM's order for + / -: the entry's Serial No (SRAL_NO) — the year's entries one after another (78, 77, 76 ...).
 * Entries saved here have no JSM serial: they follow, in date order (they are made after the imported ones).
 */
const tdsOrder = (list, fyStart) => {
  const yr = list.filter((e) => isoOf(e.transactionDate) >= fyStart);
  const ser = (e) => Number(e.jsmSralNo);
  const byDate = (a, b) => isoOf(a.transactionDate).localeCompare(isoOf(b.transactionDate))
    || String(a.refNo || '').localeCompare(String(b.refNo || ''), undefined, { numeric: true });
  const numbered = yr.filter((e) => ser(e) > 0).sort((a, b) => ser(a) - ser(b) || byDate(a, b));
  const rest = yr.filter((e) => !(ser(e) > 0)).sort(byDate);
  return [...numbered, ...rest];
};

/**
 * Tds Entry — JSM Tran_Jv_TdsEntry style voucher screen:
 * New / Edit / Save / Cancel / Find / Delete / Exit, +/- to move between saved entries.
 * Saved entries (including the ones imported from JSM) are shown read-only; New posts a fresh entry.
 */
const TdsEntryModal = ({ isOpen, onClose }) => {
  const { parties, fetchParties, fetchTdsSections, postTds } = useStore();

  const [sections, setSections] = useState({});
  const [entries, setEntries] = useState([]);
  const [form, setForm] = useState(blank());
  const [mode, setMode] = useState('view'); // 'view' | 'new'
  const [pos, setPos] = useState(-1); // index in date-ascending entries
  const [saving, setSaving] = useState(false);
  const [bootLoading, setBootLoading] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQ, setFindQ] = useState('');
  const [findSel, setFindSel] = useState(0);
  const newBtnRef = useRef(null);
  const findRef = useRef(null);

  // JSM keeps one company per year: this screen lists the current financial year (April-March) only
  const fyStart = useMemo(() => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-04-01`; }, []);
  const sorted = useMemo(() => tdsOrder(entries, fyStart), [entries, fyStart]);

  const loadEntries = useCallback(async () => {
    const list = await tdsApi.list({ deductionType: 'TDS' }).catch(() => []);
    const arr = Array.isArray(list) ? list : (list?.items || list?.data || []);
    setEntries(arr);
    return arr;
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const haveParties = (useStore.getState().parties || []).length > 0;
    setBootLoading(!haveParties);
    if (!haveParties) fetchParties().finally(() => setBootLoading(false));
    fetchTdsSections().then((res) => setSections(res?.tds || {})).catch(() => {});
    setForm(blank());
    setMode('view');
    setPos(-1);
    loadEntries().then((list) => {
      const yr = tdsOrder(list, fyStart);
      if (yr.length) { setPos(yr.length - 1); setForm(fromDoc(yr[yr.length - 1])); }
    });
    setFindOpen(false);
    setTimeout(() => newBtnRef.current?.focus(), 50);
  }, [isOpen, fetchParties, fetchTdsSections, loadEntries]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const editable = mode === 'new';

  const partyOptions = useMemo(
    () => (parties || []).map((p) => ({ value: String(p._id || p.id), label: p.name })),
    [parties]
  );

  const sectionOptions = useMemo(() => {
    const opts = Object.entries(sections).map(([code, meta]) => ({
      value: code, label: `${code} — ${meta.name} (${meta.defaultRate}%)`,
    }));
    if (form.section && !opts.some((o) => o.value === form.section)) opts.push({ value: form.section, label: form.section });
    return opts;
  }, [sections, form.section]);

  const selectedParty = useMemo(
    () => (parties || []).find((p) => String(p._id || p.id) === String(form.partyId)),
    [parties, form.partyId]
  );

  useEffect(() => {
    if (editable && selectedParty) setForm((f) => ({ ...f, pan: selectedParty.pan || f.pan || '' }));
  }, [selectedParty, editable]);

  const effectiveRate = useMemo(() => {
    if (form.rate !== '') return Number(form.rate);
    const meta = sections[form.section];
    if (!meta) return 0;
    // Higher rate without a valid 10-char PAN — mirrors backend computeTds exactly.
    return form.pan && String(form.pan).length === 10 ? meta.defaultRate : Math.max(meta.defaultRate, 20);
  }, [form.rate, form.section, form.pan, sections]);

  const tdsAmount = editable
    ? money(((Number(form.taxableAmount) || 0) * effectiveRate) / 100)
    : money(form.deductedAmount);

  const show = (i, list = sorted) => {
    if (i < 0 || i >= list.length) return;
    setPos(i);
    setForm(fromDoc(list[i]));
    setMode('view');
  };

  const handleNew = () => {
    setForm(blank());
    setMode('new');
    setPos(-1);
    setTimeout(() => document.querySelector('[data-tds-party] input, [data-tds-party] button')?.focus(), 30);
  };

  const handleCancel = () => {
    if (mode === 'new') {
      if (pos >= 0) show(pos); else { setForm(blank()); setMode('view'); }
    }
    setTimeout(() => newBtnRef.current?.focus(), 30);
  };

  const notAllowed = (what) => toast.error(`${what}: a saved TDS entry has posted ledger entries. Edit/Delete needs a reversal (pending approval) — pass a reversing JV for now.`);

  const handleSave = async (e) => {
    e?.preventDefault?.();
    if (mode !== 'new') return;
    if (!form.partyId) return toast.error('Select party');
    const amt = Number(form.taxableAmount);
    if (!amt || amt <= 0) return toast.error('Enter a valid amount');

    setSaving(true);
    try {
      const doc = await postTds({
        partyId: form.partyId,
        section: form.section,
        taxableAmount: amt,
        pan: form.pan || undefined,
        rate: form.rate !== '' ? Number(form.rate) : undefined,
        transactionDate: form.date,
        refNo: form.refNo,
        narration: form.narration,
      });
      toast.success(`TDS ₹${tdsAmount} deducted u/s ${form.section}`);
      const list = await loadEntries();
      // the same list + / - walk (this year, serial order), so the position shown is right after a save
      const next = tdsOrder(list, fyStart);
      const id = doc?._id || doc?.data?._id;
      const i = id ? next.findIndex((x) => String(x._id) === String(id)) : -1;
      if (i >= 0) { setPos(i); setForm(fromDoc(next[i])); }
      setMode('view');
      setTimeout(() => newBtnRef.current?.focus(), 30);
    } catch (err) {
      toast.error(err, { fallback: 'Failed to post TDS entry' });
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = () => {
    if (!form.partyId && !form.partyName) return;
    const party = form.partyName || selectedParty?.name || '';
    printReport({
      title: 'TDS ENTRY', filename: `TDS Entry ${form.refNo || ''}`,
      columns: [{ caption: 'Particular' }, { caption: 'Detail' }],
      lines: [
        ['V.No', form.refNo], ['Date', dmy(form.date)], ['Party', party], ['PAN', form.pan],
        ['TDS A/c', form.section], ['Amount', money(form.taxableAmount)], ['TDS %', String(form.rate || effectiveRate)],
        ['TDS Amount', tdsAmount], ['Narration', form.narration],
      ].map((cells) => ({ type: 'row', cells })),
    });
  };

  const findRows = useMemo(() => {
    const q = findQ.trim().toLowerCase();
    return sorted.map((r, i) => ({ r, i })).filter(({ r }) => !q
      || [r.partyName, r.refNo, r.section, dmy(r.transactionDate), money(r.taxableAmount)].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [sorted, findQ]);

  const openFind = () => {
    if (mode === 'new') return;
    setFindQ('');
    setFindSel(Math.max(0, pos));
    setFindOpen(true);
    setTimeout(() => findRef.current?.focus(), 30);
  };

  useEffect(() => { setFindSel(0); }, [findQ]);

  const pickFind = (row) => {
    if (!row) return;
    setFindOpen(false);
    show(row.i);
    setTimeout(() => newBtnRef.current?.focus(), 30);
  };

  const onFindKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setFindSel((s) => Math.min(findRows.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setFindSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pickFind(findRows[findSel]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFindOpen(false); }
  };

  useEffect(() => {
    document.querySelector(`[data-find-row="${findSel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [findSel]);

  // Alt shortcuts like JSM (&New, &Edit, &Save, &Cancel, &Find, &Delete, E&xit, &Print, &+ / &-).
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if (findOpen) return;
      if (e.key === 'Escape' && !e.altKey) {
        e.preventDefault();
        if (mode === 'new') handleCancel(); else onClose();
        return;
      }
      // Plain + / - (and the number-pad keys) walk the saved entries like every other JSM form,
      // except while a box is being typed in.
      if (!e.altKey && !e.ctrlKey && !e.metaKey && mode !== 'new') {
        const t = e.target;
        const typing = t && ((/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !t.readOnly && !t.disabled) || t.isContentEditable);
        const next = e.key === '+' || e.code === 'NumpadAdd' || e.key === 'PageDown';
        const prev = e.key === '-' || e.code === 'NumpadSubtract' || e.key === 'PageUp';
        if (!typing && (next || prev)) {
          e.preventDefault(); e.stopPropagation();
          show(pos < 0 ? sorted.length - 1 : pos + (next ? 1 : -1));
          return;
        }
      }
      if (!e.altKey) return;
      const k = e.key.toLowerCase();
      const map = {
        n: () => mode !== 'new' && handleNew(),
        e: () => mode !== 'new' && pos >= 0 && notAllowed('Edit'),
        s: () => handleSave(),
        c: () => handleCancel(),
        f: () => openFind(),
        d: () => mode !== 'new' && pos >= 0 && notAllowed('Delete'),
        x: () => onClose(),
        p: () => handlePrint(),
        '+': () => mode !== 'new' && show(pos < 0 ? sorted.length - 1 : pos + 1),
        '=': () => mode !== 'new' && show(pos < 0 ? sorted.length - 1 : pos + 1),
        '-': () => mode !== 'new' && show(pos < 0 ? sorted.length - 1 : pos - 1),
      };
      if (map[k]) { e.preventDefault(); e.stopPropagation(); map[k](); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  if (!isOpen) return null;

  const btn = (label, onClick, opts = {}) => (
    <button type="button" ref={opts.ref} onClick={onClick} disabled={opts.disabled} title={opts.title}
      className={`classic-erp-btn ${opts.cls || ''}`} style={{ minWidth: 60 }}>{label}</button>
  );
  const u = (s, i) => <span>{s.slice(0, i)}<u>{s[i]}</u>{s.slice(i + 1)}</span>;

  return (
    <div className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-4">
      <div className="classic-erp-window w-full max-w-3xl flex flex-col overflow-hidden relative" data-window-focus>
        <ErpBusyOverlay show={bootLoading} message="Loading…" />
        <ErpBusyOverlay show={!bootLoading && saving} message="Posting TDS…" />

        <div className="classic-erp-header shrink-0">
          <span>Tds Entry [ {mode === 'new' ? 'NEW' : (pos >= 0 ? `VIEW ${pos + 1} / ${sorted.length}` : `${sorted.length} ENTRIES`)} ]</span>
          <button className="classic-erp-close-btn" onClick={onClose}>X</button>
        </div>

        <form onSubmit={handleSave} className="p-3 space-y-3 bg-[#d4d0c8] flex-1">
          <div className="classic-erp-frame grid grid-cols-[1fr_auto] gap-3 items-center">
            <div className="flex items-center gap-2" data-tds-party>
              <span className="classic-erp-label red-label w-24">PARTY A/C</span>
              {editable ? (
                <ERPSelect className="classic-erp-select flex-1" value={form.partyId}
                  onChange={(e) => setForm((f) => ({ ...f, partyId: e.target.value }))}
                  options={partyOptions} placeholder="- Select Party -" recentKey="tds-party" />
              ) : (
                <input className="classic-erp-input flex-1 font-bold" readOnly
                  value={form.partyName || selectedParty?.name || ''} />
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="classic-erp-label w-20">Serial No</span>
              <input type="text" className="classic-erp-input w-24" readOnly tabIndex={-1} value={editable ? '' : (form.sralNo !== '' ? form.sralNo : (pos >= 0 ? pos + 1 : ''))} />
            </div>
          </div>

          <div className="classic-erp-frame grid grid-cols-3 gap-3">
            <div className="flex items-center gap-2">
              <span className="classic-erp-label w-20">J.V DATE</span>
              <input type="date" className="classic-erp-input flex-1" value={form.date} onChange={set('date')} readOnly={!editable} required />
            </div>
            <div className="flex items-center gap-2">
              <span className="classic-erp-label w-12">PAN</span>
              <input type="text" className="classic-erp-input flex-1 uppercase font-mono" value={form.pan}
                onChange={(e) => setForm((f) => ({ ...f, pan: e.target.value.toUpperCase() }))} readOnly={!editable}
                maxLength={10} title="Without a valid 10-char PAN, higher TDS rate (20%) applies automatically" />
            </div>
            <div className="flex items-center gap-2">
              <span className="classic-erp-label red-label w-20">AMOUNT</span>
              <input type="number" className="classic-erp-input flex-1 text-right font-bold" value={form.taxableAmount}
                onChange={set('taxableAmount')} readOnly={!editable} placeholder="0.00" />
            </div>
          </div>

          <div className="classic-erp-frame grid grid-cols-3 gap-3">
            <div className="flex items-center gap-2 col-span-3">
              <span className="classic-erp-label red-label w-20">Tds Head</span>
              {editable ? (
                <ERPSelect className="classic-erp-select flex-1" value={form.section}
                  onChange={(e) => setForm((f) => ({ ...f, section: e.target.value, rate: '' }))}
                  options={sectionOptions} placeholder="- Select Section -" />
              ) : <input className="classic-erp-input flex-1" readOnly value={form.section} />}
            </div>
            <div className="flex items-center gap-2">
              <span className="classic-erp-label w-20">TDS %</span>
              <input type="number" step="0.01" className="classic-erp-input flex-1 text-right" value={form.rate}
                onChange={set('rate')} readOnly={!editable} placeholder={String(effectiveRate)}
                title="Leave blank to use the section default (or 20% if PAN missing)" />
            </div>
            <div className="flex items-center gap-2">
              <span className="classic-erp-label w-24">TDS AMOUNT</span>
              <input className="classic-erp-input flex-1 text-right font-bold" readOnly value={tdsAmount} tabIndex={-1} />
            </div>
            <div className="flex items-center gap-2">
              <span className="classic-erp-label w-24">NET AMOUNT</span>
              <input className="classic-erp-input flex-1 text-right" readOnly tabIndex={-1}
                value={money((Number(form.taxableAmount) || 0) - Number(tdsAmount))} />
            </div>
          </div>

          {editable && form.pan.length !== 10 && Number(form.taxableAmount) > 0 && (
            <div className="text-[11px] text-red-600">No valid PAN — higher rate applied.</div>
          )}

          <div className="classic-erp-frame flex flex-col gap-1">
            <span className="classic-erp-label">Remark</span>
            <textarea rows={2} className="classic-erp-textarea w-full" value={form.narration} onChange={set('narration')} readOnly={!editable} />
          </div>

          {!editable && (form.spType || form.refNo) && (
            <div className="classic-erp-input text-[11px] font-mono" data-tds-ref>
              {`(REF.TYPE:${form.spType || ''})  (REF.ENT NO:${form.xxEnt || ''})  (REF.BILL NO:${form.refNo || ''})`}
            </div>
          )}

          <div className="flex flex-wrap gap-1 pt-2 border-t border-[#808080]" data-button-row>
            {btn(u('New', 0), handleNew, { ref: newBtnRef, disabled: mode === 'new' })}
            {btn(u('Edit', 0), () => notAllowed('Edit'), { disabled: mode === 'new' || pos < 0 })}
            <button type="submit" disabled={mode !== 'new' || saving} className="classic-erp-btn btn-blue" style={{ minWidth: 60 }}>
              <SaveButtonLabel saving={saving} label="Save" />
            </button>
            {btn(u('Cancel', 0), handleCancel, { disabled: mode !== 'new' })}
            {btn(u('Find', 0), openFind, { disabled: mode === 'new' })}
            {btn(u('Delete', 0), () => notAllowed('Delete'), { disabled: mode === 'new' || pos < 0 })}
            {btn(u('Exit', 1), onClose)}
            {btn('+', () => show(pos < 0 ? sorted.length - 1 : pos + 1), { disabled: mode === 'new' || pos >= sorted.length - 1, title: 'Next (Alt +)' })}
            {btn('-', () => show(pos < 0 ? sorted.length - 1 : pos - 1), { disabled: mode === 'new' || pos === 0, title: 'Previous (Alt -)' })}
            <span className="flex-1" />
            {btn(u('Print', 0), handlePrint, { disabled: !form.partyId && !form.partyName })}
          </div>
        </form>

        {findOpen && (
          <div className="absolute inset-0 bg-black/30 flex items-center justify-center z-10">
            <div className="classic-erp-window w-[95%] max-h-[85%] flex flex-col bg-[#d4d0c8]">
              <div className="classic-erp-header shrink-0">
                <span>Find Tds Entry ({findRows.length})</span>
                <button className="classic-erp-close-btn" onClick={() => setFindOpen(false)}>X</button>
              </div>
              <div className="p-2">
                <input ref={findRef} className="classic-erp-input w-full" placeholder="Search party / V.No / date / amount"
                  value={findQ} onChange={(e) => setFindQ(e.target.value)} onKeyDown={onFindKey} />
              </div>
              <div className="overflow-auto flex-1 bg-white mx-2 mb-2 border border-[#808080]">
                <table className="w-full text-[11px]">
                  <thead className="sticky top-0 bg-[#d4d0c8]">
                    <tr><th className="text-left px-1">DATE</th><th className="text-left px-1">V.NO</th><th className="text-left px-1">PARTY</th>
                      <th className="text-left px-1">TDS A/C</th><th className="text-right px-1">AMOUNT</th><th className="text-right px-1">TDS %</th><th className="text-right px-1">TDS AMT</th></tr>
                  </thead>
                  <tbody>
                    {findRows.map((row, k) => (
                      <tr key={row.r._id} data-find-row={k} onClick={() => setFindSel(k)} onDoubleClick={() => pickFind(row)}
                        className={k === findSel ? 'bg-[#000080] text-white' : ''}>
                        <td className="px-1">{dmy(row.r.transactionDate)}</td><td className="px-1">{row.r.refNo}</td>
                        <td className="px-1">{row.r.partyName}</td><td className="px-1">{row.r.section}</td>
                        <td className="px-1 text-right">{money(row.r.taxableAmount)}</td><td className="px-1 text-right">{row.r.rate}</td>
                        <td className="px-1 text-right">{money(row.r.deductedAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default TdsEntryModal;
