import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Upload, CheckCircle2, AlertTriangle } from 'lucide-react';
import Modal from '../ui/Modal';
import migrationApi from '../../api/migration.api';
import useStore from '../../store/useStore';
import { toast } from '../../store/useToastStore';
import { erpConfirm } from '../../utils/confirm';
import { downloadFullErpTemplate, parseErpWorkbook } from '../../utils/erpMigrationTemplate';

const CHUNK = 4 * 1024 * 1024;
const fmt = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const COUNT_LABELS = {
  Party: 'Parties',
  LedgerMaster: 'Ledger accounts',
  Item: 'Items',
  InventoryLot: 'Stock lots',
  Sales: 'Sales bills',
  Purchase: 'Purchase bills',
  Job: 'Mill / Job challans',
  PaymentVoucher: 'Receipts + Payments',
  DebitCreditNote: 'GST notes',
  ReturnInvoice: 'Sales returns',
  AccountingEntry: 'Ledger entries',
  BillSettlement: 'Bill outstanding records',
  StockMovement: 'Stock movements',
  TaxDeduction: 'TDS entries',
  SubMaster: 'Other masters',
};

/**
 * Full-Company Multi-Sheet Excel Migration Wizard (works identically on Web and Desktop).
 * Uses the exact same JSM migration engine (preview -> atomic apply -> reconcile -> undo)
 * The final check compares the books with this sheet's own figures; it cannot know the old software's.
 */
export default function ExcelMigrationWizard({ isOpen, onClose }) {
  const companyName = useStore((s) => s.user?.companyName || 'Imported Company');
  const fileRef = useRef(null);
  const poll = useRef(null);

  const [step, setStep] = useState('select'); // select | work | preview | applying | done | error
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState(null); // { sheets, sheetStats }
  const [busy, setBusy] = useState('');
  const [prog, setProg] = useState(null);
  const [runId, setRunId] = useState('');
  const [preview, setPreview] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState([]); // what the sheets have wrong, one per line
  const [undone, setUndone] = useState(false);

  const reload = () => {
    const st = useStore.getState();
    st.refreshAllData?.().catch(() => {});
    st.fetchItems?.();
    st.fetchParties?.();
  };

  useEffect(() => () => clearInterval(poll.current), []);
  useEffect(() => {
    if (!isOpen) return;
    setStep('select'); setFileName(''); setParsed(null); setBusy(''); setProg(null);
    setRunId(''); setPreview(null); setReport(null); setError(''); setProblems([]); setUndone(false);
  }, [isOpen]);

  const fail = (e) => {
    setError(e?.response?.data?.message || e?.message || String(e));
    setStep('error');
    setBusy('');
  };

  const handleFilePick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file, corrected, can be picked again
    if (!file) return;
    setParsed(null); setFileName(''); setProblems([]);
    try {
      setBusy('Reading Excel sheets...');
      const res = await parseErpWorkbook(file);
      if (!res.sheetStats.length) throw new Error('No populated sheets found in this workbook.');
      setFileName(file.name);
      setParsed(res);
      setBusy('');
    } catch (err) {
      setBusy('');
      toast.error(err.message || 'Could not read Excel file');
    }
  };

  const startPreview = async () => {
    if (!parsed?.sheets) return;
    try {
      setStep('work'); setPreview(null); setBusy('Preparing migration package...');
      const payload = JSON.stringify({ companyName, sheets: parsed.sheets });
      const rawBytes = new TextEncoder().encode(payload);
      const run = await migrationApi.createRun('EXCEL');
      setRunId(run.id);

      const chunks = Math.max(1, Math.ceil(rawBytes.length / CHUNK));
      for (let i = 0; i < chunks; i += 1) {
        const slice = rawBytes.slice(i * CHUNK, (i + 1) * CHUNK);
        setBusy(`Uploading part ${i + 1} of ${chunks}...`);
        setProg({ upload: i + 1, uploadTotal: chunks });
        await migrationApi.uploadChunk(run.id, i, slice);
      }
      setBusy('Validating ledgers, bills, GST & stock...');
      const done = await migrationApi.complete(run.id, rawBytes.length, { companyName });
      if (done.status !== 'uploaded') {
        setProblems(done.problems || []);
        throw new Error(done.problems?.length ? 'Nothing was imported. Correct these in the Excel file, save it and upload it again:' : 'Validation failed');
      }
      const pv = await migrationApi.preview(run.id);
      setPreview(pv);
      setBusy('');
      setStep('preview');
    } catch (err) {
      fail(err);
    }
  };

  const apply = async () => {
    try {
      setStep('applying'); setBusy('Importing all masters, bills, vouchers & ledgers...');
      await migrationApi.apply(runId);
      await new Promise((resolve, reject) => {
        poll.current = setInterval(async () => {
          try {
            const r = await migrationApi.getRun(runId);
            setProg({ stage: r.progress?.stage, done: r.progress?.done, total: r.progress?.total });
            if (r.status === 'applied') { clearInterval(poll.current); resolve(); }
            if (r.status === 'failed') { clearInterval(poll.current); reject(new Error(r.error || 'Import failed; nothing was saved.')); }
          } catch (e) { clearInterval(poll.current); reject(e); }
        }, 1200);
      });
      setBusy('Checking the imported books...');
      setReport(await migrationApi.reconcile(runId));
      setBusy('');
      setStep('done');
      reload();
    } catch (err) {
      fail(err);
    }
  };

  const undo = async () => {
    if (!(await erpConfirm({
      title: 'Undo Full Migration',
      message: 'All parties, ledgers, items, bills, vouchers, and entries created by this import will be removed. Continue?',
      confirmLabel: 'Undo Import',
      danger: true,
    }))) return;
    try {
      setBusy('Removing imported data...');
      await migrationApi.undo(runId);
      setUndone(true);
      setBusy('');
      reload();
      toast.success('Migration undone');
    } catch (err) {
      fail(err);
    }
  };

  const downloadCsv = async () => {
    const blob = await migrationApi.reportCsv(runId);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'excel-migration-reconciliation.csv'; a.click(); URL.revokeObjectURL(url);
  };

  if (!isOpen) return null;
  const mism = report?.checks?.filter((c) => !c.ok) || [];

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Full ERP Migration (Excel Template)" className="max-w-4xl">
      <div className="p-6 flex flex-col gap-4 text-slate-800 flex-1 min-h-0 overflow-y-auto text-xs">
        {busy && (
          <div className="flex items-center gap-3 border border-blue-200 bg-blue-50 rounded p-3">
            <span className="animate-spin inline-block w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full" />
            <b>{busy}</b>
            {prog?.uploadTotal && <span className="text-slate-600">part {prog.upload}/{prog.uploadTotal}</span>}
            {prog?.stage && <span className="text-slate-600">{prog.stage} {prog.total ? `${prog.done}/${prog.total}` : ''}</span>}
          </div>
        )}

        {step === 'error' && (
          <div className="border border-rose-300 bg-rose-50 rounded p-4 text-rose-800 flex flex-col gap-2">
            <div className="flex items-center gap-2 font-bold"><AlertTriangle className="w-4 h-4" /> Could not continue</div>
            <div className="whitespace-pre-wrap">{error}</div>
            {problems.length > 0 && (
              <ol className="list-decimal pl-5 max-h-72 overflow-y-auto flex flex-col gap-1">{problems.map((p) => <li key={p}>{p}</li>)}</ol>
            )}
            <div><button type="button" autoFocus onClick={() => { setStep('select'); setError(''); setProblems([]); setParsed(null); setFileName(''); }} className="px-3 py-1.5 border border-slate-300 bg-white text-slate-800 rounded font-bold">Back</button></div>
          </div>
        )}

        {step === 'select' && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-lg p-4">
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="w-8 h-8 text-blue-600 shrink-0" />
                <div>
                  <h4 className="font-bold text-blue-950 uppercase tracking-wide">Step 1: Download Standardized Multi-Sheet Template</h4>
                  <p className="text-[11px] text-blue-900/80 mt-0.5">
                    Coming from Tally, Busy, Marg, Miracle, or Vyapar? Fill your Accounts, Items, Opening Bills, Sales, Purchase, Vouchers, Notes &amp; Mill/Job sheets in this template. If anything in the file is wrong or unclear, nothing is imported and the sheet and row are shown.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => downloadFullErpTemplate(companyName)}
                className="flex items-center gap-2 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded shadow-sm shrink-0 ml-3"
              >
                <Download className="w-4 h-4" /> Download Template (.xlsx)
              </button>
            </div>

            <div
              onClick={() => fileRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-xl p-7 flex flex-col items-center justify-center gap-2 cursor-pointer bg-slate-50 hover:bg-blue-50/30 transition"
            >
              <Upload className="w-7 h-7 text-blue-600" />
              <div className="font-bold text-slate-800">
                {fileName ? `Selected: ${fileName}` : 'Step 2: Click to upload filled Full_ERP_Migration_Template.xlsx'}
              </div>
              <div className="text-[11px] text-slate-500">Must be imported into a NEW company with zero bills/vouchers yet.</div>
              <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFilePick} className="hidden" />
            </div>

            {parsed?.sheetStats?.length > 0 && (
              <div className="border border-slate-200 rounded-lg p-3 bg-white flex flex-col gap-3">
                <div className="font-bold text-slate-700">Detected Data Sheets:</div>
                <div className="flex flex-wrap gap-2">
                  {parsed.sheetStats.map((s) => (
                    <span key={s.name} className="px-2.5 py-1 rounded bg-slate-100 border border-slate-200 font-bold text-[11px]">
                      {s.name}: <span className="text-blue-700">{s.count} rows</span>
                    </span>
                  ))}
                </div>
                <div>
                  <button type="button" onClick={startPreview} className="px-5 py-2.5 bg-black text-white font-bold rounded uppercase tracking-wider">
                    Validate &amp; Preview Import
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {step === 'preview' && preview && (
          <div className="flex flex-col gap-3">
            {preview.blockers?.length > 0 && (
              <div className="border border-rose-300 bg-rose-50 rounded p-3 text-rose-800"><b>Cannot import:</b> {preview.blockers.join(' ')}</div>
            )}
            <div className="grid grid-cols-3 gap-2">
              {Object.entries(preview.counts || {}).filter(([, n]) => n > 0).map(([k, n]) => (
                <div key={k} className="bg-slate-50 border border-slate-200 rounded p-2 text-center">
                  <div className="text-[10px] uppercase font-bold text-slate-500">{COUNT_LABELS[k] || k}</div>
                  <div className="text-base font-black">{fmt(n)}</div>
                </div>
              ))}
            </div>
            <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded p-2.5">
              Totals to import &amp; verify: Sales Rs {fmt(preview.expected?.totals?.salesNet)}, Purchase Rs {fmt(preview.expected?.totals?.purchaseNet)}, Receipts Rs {fmt(preview.expected?.totals?.receipts)}, Payments Rs {fmt(preview.expected?.totals?.payments)}.
            </div>
            {preview.warningCount > 0 && (
              <div className="border border-amber-200 bg-amber-50 rounded p-2 max-h-56 overflow-y-auto text-[11px] text-amber-900">
                <b>{preview.warningCount} notes. Read them before importing:</b>
                {preview.warnings.map((w, i) => <div key={i}>- {w}</div>)}
              </div>
            )}
            <div className="flex gap-3">
              <button type="button" onClick={() => setStep('select')} className="px-4 py-2 border border-slate-300 rounded font-bold">Back</button>
              <button type="button" disabled={preview.blockers?.length > 0} onClick={apply} className="px-5 py-2.5 bg-black text-white font-bold rounded uppercase tracking-wider disabled:opacity-50">
                Import Everything
              </button>
            </div>
          </div>
        )}

        {step === 'done' && report && (
          <div className="flex flex-col gap-3">
            {undone ? (
              <div className="border border-slate-300 bg-slate-50 rounded p-3"><b>The import was undone.</b> Company restored cleanly.</div>
            ) : (
              <div className={`border rounded p-3 flex items-start gap-2 ${report.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                <div>
                  <b>{report.ok ? 'Migration complete: the books match the Excel file.' : `Migration complete: ${report.mismatched} of ${report.total} checks differ.`}</b>
                  <div>{report.matched} of {report.total} checks passed (document counts, GST/net totals, ledger balances, party outstanding, stock lots). Now compare the Trial Balance and Outstanding with your old software once.</div>
                </div>
              </div>
            )}
            {mism.length > 0 && (
              <div className="border border-rose-200 rounded max-h-48 overflow-auto">
                <table className="w-full text-[10px]">
                  <thead className="bg-slate-100"><tr><th className="p-1 text-left">Area</th><th className="p-1 text-left">Item</th><th className="p-1 text-right">Expected</th><th className="p-1 text-right">Imported</th><th className="p-1 text-right">Diff</th></tr></thead>
                  <tbody>{mism.map((c, i) => <tr key={i} className="border-t"><td className="p-1">{c.area}</td><td className="p-1">{c.key}</td><td className="p-1 text-right">{fmt(c.jsm)}</td><td className="p-1 text-right">{fmt(c.mern)}</td><td className="p-1 text-right font-bold text-rose-700">{fmt(c.diff)}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={downloadCsv} className="px-4 py-2 border border-slate-300 rounded font-bold">Download Verification Report (CSV)</button>
              {!undone && <button type="button" onClick={undo} className="px-4 py-2 border border-rose-400 text-rose-700 rounded font-bold">Undo Import</button>}
              <button type="button" onClick={onClose} className="px-5 py-2 bg-blue-600 text-white rounded font-bold uppercase tracking-wider">Done</button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
