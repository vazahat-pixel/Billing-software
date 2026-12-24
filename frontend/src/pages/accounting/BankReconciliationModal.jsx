import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from '../../components/ui/Modal';
import ErpWindowedModal from '../../components/erp/ErpWindowedModal';
import JsmFormDialog from '../../jsm/JsmFormDialog';
import { toDisplayDate, toIsoDate } from '../../jsm/winforms';
import { toast } from '../../store/useToastStore';
import useConfigStore from '../../store/useConfigStore';
import { jsmReportApi } from '../../api/jsmReport.api';
import { accountingApi } from '../../api/accounting.api';
import { fmtDate, fmtMoney } from '../../utils/invoiceHelpers';
import '../../jsm/jsm.css';

/**
 * JSM Bank Reconciliation, as in Jsm_Winsoft.exe:
 *  1. the small "Bank Reconciliation" box (Rpt_CB1_Reconsilation, drawn from its blueprint): From / To,
 *     Bank, 1-Both / 2-Receipt / 3-Payment, Order By, Record Status, Include LastYear, Manual Clr.Date;
 *  2. Ok opens "Bank Reconcilation Entry" (Rpt_CB1_Reconsilation_DataGrid): '+' clears the row
 *     (Clearing Date box, else the entry date), Del removes it, F5 goes to the Clearing Date box; with
 *     Manual Clr.Date the Clear Date column is typed in. Update & Screen writes only the clear dates
 *     (PUT /accounting/payments/clear-dates) and shows the statement.
 */
const FORM = 'Rpt_CB1_Reconsilation';
let blueprintPromise = null;

const ymd = (d) => (d ? String(d).slice(0, 10) : '');
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fyStartOf = (fy) => {
  if (fy && /^\d{4}/.test(String(fy))) return `${String(fy).slice(0, 4)}-04-01`;
  const now = new Date();
  return `${now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1}-04-01`;
};
// JSM txt_dt_from_Leave: To = the last day of From's month
const monthEnd = (iso) => {
  const [y, m] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
};
const isBankA = (b) => /^bank a\/?c$/i.test(String(b).trim());

export default function BankReconciliationModal({ isOpen, onClose, bankName: initialBank = '' }) {
  const fy = useConfigStore((s) => s.companySettings?.financialYear || s.financialYear);
  const [form, setForm] = useState(null);
  const [banks, setBanks] = useState([]);
  const [st, setSt] = useState({});
  const [clrDate, setClrDate] = useState('');
  const [rows, setRows] = useState(null);
  const [orig, setOrig] = useState({});
  const [bookBalance, setBookBalance] = useState(0);
  const [params, setParams] = useState(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('entry');
  const gridRef = useRef(null);
  const clrRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    blueprintPromise ||= import('../../jsm/blueprint/forms.json').then((m) => m.default);
    blueprintPromise.then((f) => setForm(f[FORM] || null)).catch(() => setForm(null));
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const start = toDisplayDate(fyStartOf(fy));
    // JSM Load: From = To = the year's first date, 1-Both, X.By Date, Record Status All
    setSt({
      txt_dt_from: start, txt_dt_to: start, txt_name1: '',
      Rdbtn_Both: true, Rdbtn_Receipt: false, Rdbtn_Payment: false,
      Rdbtn_ByDate: true, Rdbtn_ByChqNo: false, Rdbtn_ByClearDate: false,
      Cbo_Tick: 'All', Chk_Include_Lastyear: false, Chk_Manual_ClrDate: false,
    });
    setRows(null);
    setClrDate('');
    setView('entry');
    const pick = (list) => {
      setBanks(list);
      const hit = list.find((b) => b.toLowerCase() === String(initialBank || '').trim().toLowerCase());
      setSt((s) => ({ ...s, txt_name1: hit || list.find((b) => !isBankA(b)) || list[0] || '' }));
    };
    jsmReportApi.options(FORM)
      .then((o) => {
        const list = o?.banks || [];
        if (list.length) { pick(list); return; }
        throw new Error('no banks');
      })
      .catch(async () => {
        // the report's own list failed or came back empty: the bank ledgers from the accounts list
        try {
          const all = await accountingApi.listLedgers();
          const list = all.filter((l) => l.accountType === 'Bank' && l.isActive !== false).map((l) => l.name).filter(Boolean).sort();
          pick(list);
          if (!list.length) toast.error('No bank account found — create a ledger with Account Type "Bank"');
        } catch (e) {
          pick([]);
          toast.error(e?.message || 'Could not load the bank list');
        }
      });
  }, [isOpen, initialBank, fy]);

  // From typed in full: To becomes that month's last day (JSM txt_dt_from_Leave)
  const onFormChange = useCallback((upd) => {
    setSt((prev) => {
      const next = typeof upd === 'function' ? upd(prev) : upd;
      if (next.txt_dt_from !== prev.txt_dt_from) {
        const iso = toIsoDate(next.txt_dt_from);
        if (iso) return { ...next, txt_dt_to: toDisplayDate(monthEnd(iso)) };
      }
      return next;
    });
  }, []);

  // JSM does it every time the cursor leaves From, changed or not: Enter straight through the box must
  // give the whole month, not the single first day
  const onFormBlur = (e) => {
    if (e.target?.dataset?.field !== 'txt_dt_from') return;
    const iso = toIsoDate(e.target.value);
    if (iso) setSt((s) => ({ ...s, txt_dt_to: toDisplayDate(monthEnd(iso)) }));
  };

  const formForBanks = useMemo(() => {
    if (!form) return null;
    // JSM's Bank box opens the bank accounts' Record List; here it is the list itself
    return {
      ...form,
      controls: form.controls.map((c) => (c.name === 'txt_name1' ? { ...c, type: 'Js1_ComboBox', items: banks.length ? banks : [''] } : c)),
    };
  }, [form, banks]);

  const load = useCallback(async () => {
    const from = toIsoDate(st.txt_dt_from);
    const to = toIsoDate(st.txt_dt_to);
    const bank = st.txt_name1 || '';
    if (!from || !to) { toast.error('Enter From and To dates'); return; }
    if (!bank) { toast.error('Select a bank'); return; }
    const p = {
      from, to, bankName: bank,
      txType: st.Rdbtn_Receipt ? 'Receipt' : (st.Rdbtn_Payment ? 'Payment' : 'Both'),
      sortBy: st.Rdbtn_ByChqNo ? 'By ChqNo' : (st.Rdbtn_ByClearDate ? 'By ClearDate' : 'By Date'),
      status: st.Cbo_Tick || 'All',
      includeLastYear: st.Chk_Include_Lastyear ? 'Y' : 'N',
      manual: Boolean(st.Chk_Manual_ClrDate),
      fromText: st.txt_dt_from, toText: st.txt_dt_to,
    };
    setBusy(true);
    try {
      const res = await jsmReportApi.runPost(FORM, p);
      const list = (res?.rows || []).map((r) => ({ ...r, CLEAR_DATE: ymd(r.CLEAR_DATE) }));
      setRows(list);
      setOrig(Object.fromEntries(list.map((r) => [r._id, r.CLEAR_DATE])));
      setBookBalance(Number(res?.summary?.bookBalance || 0));
      setParams(p);
      setActive(0);
      setView('grid');
      setTimeout(() => (p.manual ? clrRef.current : gridRef.current)?.focus(), 30);
    } catch (e) {
      toast.error(e?.message || 'Could not load bank entries');
    } finally {
      setBusy(false);
    }
  }, [st]);

  const to = params?.to || '';
  // JSM Get_ClosingBalance: Deposit / Withdrawal = listed entries with no clear date or one after To;
  // Bank Statement = Ledger balance + Withdrawal - Deposit
  const totals = useMemo(() => {
    let depNC = 0; let wdNC = 0;
    (rows || []).forEach((r) => {
      if (r.CLEAR_DATE && (!to || r.CLEAR_DATE <= to)) return;
      depNC += r2(r.DEPOSITS); wdNC += r2(r.WITHDRAWAL);
    });
    return { depNC: r2(depNC), wdNC: r2(wdNC), bank: r2(bookBalance - depNC + wdNC) };
  }, [rows, bookBalance, to]);

  const running = useMemo(() => {
    let bal = 0;
    return (rows || []).map((r) => { bal = r2(bal + r2(r.DEPOSITS) - r2(r.WITHDRAWAL)); return bal; });
  }, [rows]);

  const changed = useMemo(
    () => (rows || []).filter((r) => (r.CLEAR_DATE || '') !== (orig[r._id] || '')),
    [rows, orig],
  );

  const setRowClear = (idx, value) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, CLEAR_DATE: value } : r)));
  };

  const onGridKey = (e) => {
    if (!rows?.length) return;
    const inInput = e.target.tagName === 'INPUT';
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !inInput)) {
      e.preventDefault();
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === '+' || e.key === 'Add') {
      e.preventDefault();
      setRowClear(active, clrDate || ymd(rows[active].ENT_DATE));
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === 'Delete' && !inInput) {
      e.preventDefault();
      setRowClear(active, '');
    } else if (e.key === 'F5') {
      e.preventDefault();
      clrRef.current?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      backToFilter();
    }
  };

  useEffect(() => {
    if (view !== 'grid') return;
    const el = gridRef.current?.querySelector(`[data-row="${active}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, view]);

  const save = async () => {
    if (!changed.length) { toast.info?.('No clear dates changed'); return true; }
    setBusy(true);
    try {
      await accountingApi.setClearDates(changed.map((r) => ({ id: r._id, clearDate: r.CLEAR_DATE || null })));
      setOrig(Object.fromEntries(rows.map((r) => [r._id, r.CLEAR_DATE])));
      toast.success(`${changed.length} clear date(s) updated`);
      return true;
    } catch (e) {
      toast.error(e?.message || 'Update failed');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const updateAndScreen = async () => {
    if (await save()) setView('statement');
  };

  const printStatement = () => {
    if (view !== 'statement') setView('statement');
    setTimeout(() => window.print(), 100);
  };

  const unsavedOk = () => !changed.length || window.confirm(`${changed.length} clear date change(s) not saved. Leave anyway?`);
  function backToFilter() {
    if (!unsavedOk()) return;
    setRows(null);
    setView('entry');
  }
  const close = () => { if (unsavedOk()) onClose?.(); };

  const onButton = (name) => {
    if (name === 'btn_exit') { onClose?.(); return; }
    if (name === 'btn_screen') load();
  };

  if (!isOpen) return null;

  if (view === 'entry') {
    return (
      <ErpWindowedModal
        isOpen
        onClose={onClose}
        title={form?.title || 'Bank Reconciliation'}
        windowId={`jsm-${FORM}`}
        initialSize={form ? { w: form.width + 24, h: form.height + 56 } : { w: 452, h: 321 }}
      >
        {({ WindowControls }) => (
          <div className="jsm-window">
            <div className="jsm-titlebar">
              <span>{form?.title || 'Bank Reconciliation'}</span>
              <WindowControls />
            </div>
            {formForBanks
              ? <div onBlur={onFormBlur}><JsmFormDialog form={formForBanks} state={st} onChange={onFormChange} onButton={onButton} busy={busy} /></div>
              : <div style={{ padding: 16 }}>Loading…</div>}
          </div>
        )}
      </ErpWindowedModal>
    );
  }

  const manual = Boolean(params?.manual);
  const notClearRows = (rows || []).filter((r) => !(r.CLEAR_DATE && r.CLEAR_DATE <= to));

  return (
    <Modal isOpen={isOpen} onClose={backToFilter} bare className="bank-recon-wrap">
      <div className="classic-erp-window bank-recon-window" style={{ width: 'min(1154px, calc(100vw - var(--erp-rail-w, 0px) - 40px))', maxWidth: '100%', maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div className="classic-erp-header"><span className="erp-window-title">Bank Reconcilation Entry - {params?.bankName}</span></div>
        <div className="bank-recon-strip print:hidden">
          <span className="k1">To Select = Press ( + )   |     To Unselect = Press ( Del  )</span>
          <span className="k2">F5-&gt; Clearing Date · Esc-&gt; Back</span>
          <span className="per">{params?.fromText} To {params?.toText}</span>
        </div>

        {view === 'grid' && rows && (
          <div ref={gridRef} tabIndex={0} onKeyDown={onGridKey} className="bank-recon-grid" style={{ flex: 1, overflow: 'auto', outline: 'none' }}>
            <table>
              <thead><tr>
                <th>Date</th><th>Chq/DD No</th><th>Book / Party</th><th className="num">Deposits</th>
                <th className="num">Withdrawal</th><th>Clear Date</th><th>Remark 1</th><th>Remark 2</th><th className="num">Running Bal</th>
              </tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r._id} data-row={i} className={i === active ? 'is-active' : ''} onClick={() => setActive(i)}>
                    <td>{fmtDate(r.ENT_DATE)}</td>
                    <td>{r.CHQ_DD_NO}</td>
                    <td>{r.BOOK}</td>
                    <td className="num">{r.DEPOSITS ? fmtMoney(r.DEPOSITS) : ''}</td>
                    <td className="num">{r.WITHDRAWAL ? fmtMoney(r.WITHDRAWAL) : ''}</td>
                    <td className={manual ? 'is-manual' : ''}>
                      {manual
                        ? <input type="date" value={r.CLEAR_DATE || ''} onFocus={() => setActive(i)}
                          onChange={(e) => setRowClear(i, e.target.value)}
                          className={(r.CLEAR_DATE || '') !== (orig[r._id] || '') ? 'is-dirty' : ''} />
                        : <span className={(r.CLEAR_DATE || '') !== (orig[r._id] || '') ? 'is-dirty' : ''}>{r.CLEAR_DATE ? fmtDate(r.CLEAR_DATE) : ''}</span>}
                    </td>
                    <td className="rmk" title={r.REMARK_1}>{r.REMARK_1}</td>
                    <td className="rmk" title={r.REMARK_2}>{r.REMARK_2}</td>
                    <td className="num">{fmtMoney(running[i])}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={9} style={{ textAlign: 'center', padding: 16 }}>No bank entries in this period</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {view === 'statement' && rows && (
          <div className="bank-recon-statement" style={{ flex: 1, overflow: 'auto', padding: 12 }}>
            <h3 style={{ textAlign: 'center', margin: 0 }}>Bank Reconcilation Statment - {params?.bankName}</h3>
            <div style={{ textAlign: 'center' }}>FROM : {params?.fromText}  To  {params?.toText}</div>
            <table>
              <tbody>
                <tr><td>Balance as per Accounts</td><td className="num">{fmtMoney(Math.abs(bookBalance))} {bookBalance < 0 ? 'Cr' : 'Dr'}</td></tr>
                <tr><td>Less : Cheque Deposited but Not Cleared</td><td className="num">{fmtMoney(totals.depNC)}</td></tr>
                <tr><td>Add : Cheque Issued but Not Cleared</td><td className="num">{fmtMoney(totals.wdNC)}</td></tr>
                <tr><th>Balance as per Bank Statement</th><th className="num">{fmtMoney(Math.abs(totals.bank))} {totals.bank < 0 ? 'Cr' : 'Dr'}</th></tr>
              </tbody>
            </table>
            {notClearRows.length > 0 && (
              <table style={{ marginTop: 10 }}>
                <thead><tr><th>Date</th><th>Chq/DD No</th><th>Party</th><th className="num">Deposit</th><th className="num">Withdrawal</th></tr></thead>
                <tbody>
                  {notClearRows.map((r) => (
                    <tr key={r._id}><td>{fmtDate(r.ENT_DATE)}</td><td>{r.CHQ_DD_NO}</td><td>{r.BOOK}</td>
                      <td className="num">{r.DEPOSITS ? fmtMoney(r.DEPOSITS) : ''}</td>
                      <td className="num">{r.WITHDRAWAL ? fmtMoney(r.WITHDRAWAL) : ''}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        <div className="bank-recon-footer print:hidden">
          <div className="bank-recon-bal">
            <span>Balance as Per Ledger : <b>{fmtMoney(Math.abs(bookBalance))} {bookBalance < 0 ? 'Cr' : 'Dr'}</b></span>
            <span>Deposit <b>{fmtMoney(totals.depNC)}</b></span>
            <span>Withdrawal <b>{fmtMoney(totals.wdNC)}</b></span>
            <span>Balance as Per Bank Statement : <b>{fmtMoney(Math.abs(totals.bank))} {totals.bank < 0 ? 'Cr' : 'Dr'}</b></span>
            {changed.length > 0 && <span className="is-dirty">{changed.length} unsaved</span>}
          </div>
          <div className="bank-recon-btns">
            <label className="bank-recon-clr">Clearing Date
              <input ref={clrRef} type="date" value={clrDate} onChange={(e) => setClrDate(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); gridRef.current?.focus(); } }}
                title="'+' in the grid puts this date (blank = entry date)" />
            </label>
            {view === 'statement' && <button type="button" className="classic-erp-btn" onClick={() => setView('grid')}>Back</button>}
            <button type="button" className="classic-erp-btn btn-blue" onClick={updateAndScreen} disabled={!rows || busy}>Update &amp; Screen</button>
            <button type="button" className="classic-erp-btn" onClick={printStatement} disabled={!rows}>Print</button>
            <button type="button" className="classic-erp-btn" onClick={close}>Exit</button>
          </div>
        </div>
      </div>
      <style>{`
        .bank-recon-window { background:#fff; }
        .bank-recon-strip { display:flex; gap:24px; align-items:center; padding:4px 10px; background:#20b2aa; font-size:12.5px; font-weight:700; }
        .bank-recon-strip .k1 { background:#ffe0c0; color:#800000; padding:1px 8px; white-space:pre; }
        .bank-recon-strip .k2 { background:#ffffc0; color:#800000; padding:1px 8px; }
        .bank-recon-strip .per { margin-left:auto; color:#fff; }
        .bank-recon-grid table, .bank-recon-statement table { width:100%; border-collapse:collapse; font-size:12.5px; }
        .bank-recon-grid th { position:sticky; top:0; background:#1f4e8c; color:#fff; padding:4px 6px; text-align:left; }
        .bank-recon-grid td, .bank-recon-statement td, .bank-recon-statement th { border-bottom:1px solid #e3e3e3; padding:3px 6px; }
        .bank-recon-grid th, .bank-recon-grid td { white-space:nowrap; }
        .bank-recon-grid td.rmk { max-width:260px; overflow:hidden; text-overflow:ellipsis; }
        .bank-recon-grid .num, .bank-recon-statement .num { text-align:right; }
        .bank-recon-grid tr.is-active td { background:#ffe9a8; }
        .bank-recon-grid td.is-manual { background:#add8e6; }
        .bank-recon-grid input[type=date] { height:22px; font-size:12px; border:1px solid #ccc; }
        .bank-recon-grid .is-dirty, .bank-recon-bal .is-dirty { color:#b00; font-weight:700; }
        .bank-recon-footer { display:flex; flex-direction:column; gap:6px; padding:6px 10px; background:#808080; color:#fff; }
        .bank-recon-bal { display:flex; gap:18px; flex-wrap:wrap; font-size:13px; align-items:center; }
        .bank-recon-bal b { background:#fff; color:#000; padding:1px 6px; }
        .bank-recon-bal span:nth-child(4) b { background:#c0ffc0; }
        .bank-recon-btns { display:flex; gap:6px; align-items:center; flex-wrap:wrap; justify-content:flex-end; }
        .bank-recon-clr { display:flex; align-items:center; gap:6px; background:#c0c0c0; color:#000; padding:3px 8px; font-weight:700; font-size:12.5px; margin-right:auto; }
        .bank-recon-clr input { height:22px; font-size:12.5px; }
      `}</style>
    </Modal>
  );
}
