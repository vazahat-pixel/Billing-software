import React, { useState, useEffect, useMemo } from 'react';
import ErpWindowedModal from '../../components/erp/ErpWindowedModal';
import useStore from '../../store/useStore';
import { toast } from '../../store/useToastStore';
import { ErpBusyOverlay } from '../../components/ui/loaders';

const todayISO = () => new Date().toISOString().split('T')[0];

const TABS = [
  { key: 'yearClose', label: 'Closing / UnClosing Year' },
  { key: 'newYear', label: 'New A/c Year (Manual)' },
  { key: 'mismatch', label: 'MisMatch Data Scanner' },
  { key: 'series', label: 'Missing Series' },
  { key: 'duplicates', label: 'Duplicate Entries' },
];

const fmtDay = (d) => (d ? new Date(d).toLocaleDateString('en-GB') : '');
const fmtTime = (d) => (d ? new Date(d).toLocaleString('en-GB') : '');

/**
 * System Utilities — Year Closing/Reopening, New Financial Year, MisMatch Scanner, Missing Series.
 * Deliberately excludes Restore, Voucher ReIndex (renumbering), Bulk WhatsApp delivery, and
 * Email/SMTP setup — none of those have safe existing backend logic; building them rushed
 * risks real data loss or corruption, so they're left out rather than faked.
 */
const SERIES_MODULES = ['All', 'Sales', 'Purchase', 'Cash/Bank', 'Process Issue', 'Additional Job Issue'];

const SystemUtilitiesModal = ({ isOpen, onClose, initialTab = 'yearClose' }) => {
  const {
    fetchFinancialYears, createFinancialYear, validateYearClose,
    closeFinancialYear, reopenFinancialYear, fetchMismatchScan, fetchMissingSeries, fetchDuplicateEntries,
  } = useStore();
  const [dups, setDups] = useState(null);

  const [tab, setTab] = useState(initialTab);
  const [seriesModule, setSeriesModule] = useState('All');
  const [seriesBook, setSeriesBook] = useState('All');
  const [seriesRecPay, setSeriesRecPay] = useState('ALL');
  const [seriesVouCheq, setSeriesVouCheq] = useState('V');
  const [seriesFrom, setSeriesFrom] = useState('');
  const [seriesTo, setSeriesTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [years, setYears] = useState([]);
  const [selectedFyId, setSelectedFyId] = useState('');
  const [validation, setValidation] = useState(null);
  const [closeConfirmText, setCloseConfirmText] = useState('');
  const [nextFyCode, setNextFyCode] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [reopenConfirmText, setReopenConfirmText] = useState('');

  const [newYearCode, setNewYearCode] = useState('');
  const [newYearStart, setNewYearStart] = useState(todayISO());
  const [newYearEnd, setNewYearEnd] = useState(todayISO());

  const [mismatch, setMismatch] = useState(null);
  const [series, setSeries] = useState(null);

  useEffect(() => {
    if (!isOpen) return;
    setTab(initialTab || 'yearClose');
    setLoading(true);
    fetchFinancialYears().then(setYears).finally(() => setLoading(false));
    setValidation(null);
    setCloseConfirmText('');
    setReopenReason('');
    setReopenConfirmText('');
  }, [isOpen, initialTab, fetchFinancialYears]);

  const selectedFy = useMemo(
    () => years.find((y) => String(y._id || y.id) === String(selectedFyId)),
    [years, selectedFyId]
  );

  const handleValidate = async () => {
    if (!selectedFyId) return toast.error('Select a financial year');
    setLoading(true);
    try {
      const result = await validateYearClose(selectedFyId);
      setValidation(result);
      if (result?.exceptions?.length) toast.error(`${result.exceptions.length} issue(s) found — cannot close yet`);
      else toast.success('No blocking issues — safe to close');
    } catch (err) {
      toast.error(err, { fallback: 'Validation failed' });
    } finally {
      setLoading(false);
    }
  };

  const handleClose = async () => {
    if (closeConfirmText !== 'CLOSE') return toast.error('Type CLOSE to confirm');
    if (!validation || validation.exceptions?.length) return toast.error('Validate first — issues must be resolved');
    setLoading(true);
    try {
      await closeFinancialYear({ financialYearId: selectedFyId, nextFyCode: nextFyCode || undefined });
      toast.success('Financial year closed — balances carried forward');
      setCloseConfirmText('');
      setValidation(null);
      setYears(await fetchFinancialYears());
    } catch (err) {
      toast.error(err, { fallback: 'Failed to close year' });
    } finally {
      setLoading(false);
    }
  };

  const handleReopen = async () => {
    if (reopenConfirmText !== 'REOPEN') return toast.error('Type REOPEN to confirm');
    if (!reopenReason.trim()) return toast.error('Reason is required to reopen a closed year');
    setLoading(true);
    try {
      await reopenFinancialYear({ financialYearId: selectedFyId, reason: reopenReason });
      toast.success('Financial year reopened');
      setReopenConfirmText('');
      setReopenReason('');
      setYears(await fetchFinancialYears());
    } catch (err) {
      toast.error(err, { fallback: 'Failed to reopen year' });
    } finally {
      setLoading(false);
    }
  };

  const handleCreateYear = async () => {
    if (!newYearCode || !newYearStart || !newYearEnd) return toast.error('Fill code, start and end date');
    setLoading(true);
    try {
      await createFinancialYear({ code: newYearCode, startDate: newYearStart, endDate: newYearEnd });
      toast.success(`Financial year ${newYearCode} created`);
      setNewYearCode('');
      setYears(await fetchFinancialYears());
    } catch (err) {
      toast.error(err, { fallback: 'Failed to create financial year' });
    } finally {
      setLoading(false);
    }
  };

  const runMismatchScan = async () => {
    setLoading(true);
    try {
      setMismatch(await fetchMismatchScan());
    } finally {
      setLoading(false);
    }
  };

  const runSeriesScan = async (overrides = {}) => {
    setLoading(true);
    try {
      const mod = overrides.module ?? seriesModule;
      const params = {
        module: mod,
        book: overrides.book ?? seriesBook,
        recPay: mod === 'Cash/Bank' ? (overrides.recPay ?? seriesRecPay) : 'ALL',
        vouOrCheq: mod === 'Cash/Bank' ? (overrides.vouOrCheq ?? seriesVouCheq) : 'V',
        from: (overrides.from ?? seriesFrom) || undefined,
        to: (overrides.to ?? seriesTo) || undefined,
      };
      setSeries(await fetchMissingSeries(params));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && tab === 'series' && !series) {
      runSeriesScan();
    }
  }, [isOpen, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const runDuplicateScan = async () => {
    setLoading(true);
    try {
      setDups(await fetchDuplicateEntries());
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <ErpWindowedModal isOpen={isOpen} onClose={onClose} title="System Utilities" windowId="systemUtilities" bare>
      {({ WindowControls }) => (
        <div className="classic-erp-window erp-density flex flex-col h-full min-h-0 !max-h-none">
          <ErpBusyOverlay show={loading} message="Working…" />
          <div className="classic-erp-header shrink-0">
            <span className="erp-window-title truncate">System Utilities</span>
            <WindowControls />
          </div>

          <div className="classic-erp-body flex-1 overflow-y-auto min-h-0 flex flex-col gap-2 p-2">
            <div className="flex items-center gap-1 border-b border-slate-300 flex-wrap">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`px-3 py-1 text-[11px] font-bold border-b-2 -mb-px ${tab === t.key ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500'}`}
                  onClick={() => setTab(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === 'yearClose' && (
              <div className="classic-erp-frame flex flex-col gap-3 text-[11px]">
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Financial Year:</span>
                  <select className="classic-erp-select flex-1" value={selectedFyId} onChange={(e) => { setSelectedFyId(e.target.value); setValidation(null); }}>
                    <option value="">- Select -</option>
                    {years.map((y) => (
                      <option key={y._id || y.id} value={y._id || y.id}>
                        {y.code} {y.isClosed ? '(Closed)' : y.isActive ? '(Active)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedFy && !selectedFy.isClosed && (
                  <div className="flex flex-col gap-2 bg-amber-50 border border-amber-300 rounded p-2">
                    <div className="font-bold text-amber-800">Close {selectedFy.code}</div>
                    <p className="text-slate-600">Validates trial balance + journal integrity first. Closing carries P&L into Retained Earnings and rolls balances into the next year — this cannot be casually undone.</p>
                    <button type="button" className="classic-erp-btn w-fit" onClick={handleValidate} disabled={loading}>1. Validate</button>
                    {validation && (
                      validation.exceptions?.length ? (
                        <ul className="text-red-700 list-disc pl-4">
                          {validation.exceptions.map((e, i) => <li key={i}>{e}</li>)}
                        </ul>
                      ) : (
                        <div className="text-green-700 font-bold">✓ Validated — no blocking issues</div>
                      )
                    )}
                    {validation && !validation.exceptions?.length && (
                      <>
                        <div className="classic-erp-field">
                          <span className="classic-erp-label">Next FY Code:</span>
                          <input type="text" className="classic-erp-input flex-1" value={nextFyCode} onChange={(e) => setNextFyCode(e.target.value)} placeholder="e.g. 2026-27 (auto if blank)" />
                        </div>
                        <div className="classic-erp-field">
                          <span className="classic-erp-label">Type CLOSE:</span>
                          <input type="text" className="classic-erp-input flex-1 font-mono" value={closeConfirmText} onChange={(e) => setCloseConfirmText(e.target.value)} />
                        </div>
                        <button type="button" className="classic-erp-btn btn-red w-fit" onClick={handleClose} disabled={loading || closeConfirmText !== 'CLOSE'}>2. Close Year</button>
                      </>
                    )}
                  </div>
                )}

                {selectedFy?.isClosed && (
                  <div className="flex flex-col gap-2 bg-rose-50 border border-rose-300 rounded p-2">
                    <div className="font-bold text-rose-800">Reopen {selectedFy.code}</div>
                    <p className="text-slate-600">Does not automatically reverse the closing/carry-forward entries — reopen only if you understand the accounting impact.</p>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Reason *:</span>
                      <input type="text" className="classic-erp-input flex-1" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} placeholder="Required — why are you reopening?" />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Type REOPEN:</span>
                      <input type="text" className="classic-erp-input flex-1 font-mono" value={reopenConfirmText} onChange={(e) => setReopenConfirmText(e.target.value)} />
                    </div>
                    <button type="button" className="classic-erp-btn btn-red w-fit" onClick={handleReopen} disabled={loading || reopenConfirmText !== 'REOPEN' || !reopenReason.trim()}>Reopen Year</button>
                  </div>
                )}
              </div>
            )}

            {tab === 'newYear' && (
              <div className="classic-erp-frame flex flex-col gap-2 text-[11px] max-w-md">
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Code:</span>
                  <input type="text" className="classic-erp-input flex-1" value={newYearCode} onChange={(e) => setNewYearCode(e.target.value)} placeholder="2026-27" />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Start Date:</span>
                  <input type="date" className="classic-erp-input flex-1" value={newYearStart} onChange={(e) => setNewYearStart(e.target.value)} />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label">End Date:</span>
                  <input type="date" className="classic-erp-input flex-1" value={newYearEnd} onChange={(e) => setNewYearEnd(e.target.value)} />
                </div>
                <button type="button" className="classic-erp-btn btn-blue w-fit" onClick={handleCreateYear} disabled={loading}>Create Financial Year</button>
              </div>
            )}

            {tab === 'mismatch' && (
              <div className="classic-erp-frame flex flex-col gap-2 text-[11px]">
                <button type="button" className="classic-erp-btn btn-blue w-fit" onClick={runMismatchScan} disabled={loading}>Run Scan</button>
                {mismatch && (
                  <pre className="bg-slate-50 border border-slate-300 rounded p-2 overflow-auto max-h-96 text-[10px]">{JSON.stringify(mismatch, null, 2)}</pre>
                )}
              </div>
            )}

            {tab === 'series' && (
              <div className="classic-erp-frame flex flex-col gap-2 text-[11px]">
                <div className="grid grid-cols-1 md:grid-cols-6 gap-2 items-end bg-slate-50 border border-slate-200 rounded p-2">
                  <div className="md:col-span-2 flex flex-col gap-0.5">
                    <label className="text-[10px] font-bold text-slate-600">Select (Module):</label>
                    <select
                      className="classic-erp-select"
                      value={seriesModule}
                      onChange={(e) => { setSeriesModule(e.target.value); setSeriesBook('All'); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.closest('.grid')?.querySelector('[data-series="book"]')?.focus(); } }}
                    >
                      {SERIES_MODULES.map((m) => <option key={m} value={m}>{m === 'All' ? 'All Modules' : m}</option>)}
                    </select>
                  </div>
                  <div className="md:col-span-2 flex flex-col gap-0.5">
                    <label className="text-[10px] font-bold text-slate-600">Book:</label>
                    <select
                      data-series="book"
                      className="classic-erp-select"
                      value={seriesBook}
                      onChange={(e) => setSeriesBook(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const next = seriesModule === 'Cash/Bank' ? 'recpay' : 'from';
                          e.currentTarget.closest('.grid')?.querySelector(`[data-series="${next}"]`)?.focus();
                        }
                      }}
                    >
                      <option value="All">All Books</option>
                      {(seriesModule === 'All'
                        ? Object.values(series?.booksByModule || {}).flat()
                        : (series?.booksByModule?.[seriesModule] || [])
                      ).filter((v, i, a) => a.indexOf(v) === i).map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </div>
                  {seriesModule === 'Cash/Bank' ? (
                    <>
                      <div className="flex flex-col gap-0.5">
                        <label className="text-[10px] font-bold text-slate-600">Rec / Pay:</label>
                        <select
                          data-series="recpay"
                          className="classic-erp-select"
                          value={seriesRecPay}
                          onChange={(e) => setSeriesRecPay(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.closest('.grid')?.querySelector('[data-series="voucheq"]')?.focus(); } }}
                        >
                          <option value="ALL">All</option>
                          <option value="R">R - Receipt</option>
                          <option value="P">P - Payment</option>
                        </select>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <label className="text-[10px] font-bold text-slate-600">Vou / Cheq:</label>
                        <select
                          data-series="voucheq"
                          className="classic-erp-select"
                          value={seriesVouCheq}
                          onChange={(e) => setSeriesVouCheq(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.closest('.grid')?.querySelector('[data-series="from"]')?.focus(); } }}
                        >
                          <option value="V">V - Voucher No</option>
                          <option value="C">C - Cheque No</option>
                        </select>
                      </div>
                    </>
                  ) : null}
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[10px] font-bold text-slate-600">From No:</label>
                    <input
                      data-series="from"
                      type="number"
                      className="classic-erp-input"
                      placeholder="Auto"
                      value={seriesFrom}
                      onChange={(e) => setSeriesFrom(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.closest('.grid')?.querySelector('[data-series="to"]')?.focus(); } }}
                    />
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <label className="text-[10px] font-bold text-slate-600">To No:</label>
                    <input
                      data-series="to"
                      type="number"
                      className="classic-erp-input"
                      placeholder="Auto"
                      value={seriesTo}
                      onChange={(e) => setSeriesTo(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); runSeriesScan(); } }}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="button" className="classic-erp-btn btn-blue" onClick={() => runSeriesScan()} disabled={loading}>Ok / Scan</button>
                  </div>
                </div>
                {series && (
                  <>
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span>Scanned {series.totalDocs ?? (series.sales.total + series.purchase.total)} entry(s) — {series.totalGaps ?? 0} missing number(s){(series.totalGaps ?? 0) > Math.min(500, (series.rows || []).length) ? ` (first ${Math.min(500, (series.rows || []).length)} shown, give From / To No to narrow)` : ''}</span>
                    </div>
                    {(series.rows || []).length === 0 ? (
                      <div className="text-green-700 font-bold">✓ No missing series gaps detected</div>
                    ) : (
                      <div className="overflow-auto max-h-80 border border-slate-300">
                        <table className="w-full text-[10px] border-collapse">
                          <thead className="bg-slate-100 sticky top-0">
                            <tr>
                              <th className="p-1 text-left">#</th>
                              <th className="p-1 text-left">Module</th>
                              <th className="p-1 text-left">Book</th>
                              <th className="p-1 text-left">Side</th>
                              <th className="p-1 text-right">Missing No</th>
                              <th className="p-1 text-left">Range</th>
                            </tr>
                          </thead>
                          <tbody>
                            {series.rows.slice(0, 500).map((g, i) => (
                              <tr key={i} className="border-t hover:bg-amber-50">
                                <td className="p-1">{i + 1}</td>
                                <td className="p-1 font-bold">{g.module}</td>
                                <td className="p-1">{g.book}</td>
                                <td className="p-1">{g.recPay || '-'}</td>
                                <td className="p-1 text-right font-mono font-bold text-red-700">{g.displayNo || `${g.prefix}${g.missingNumber}`}</td>
                                <td className="p-1 text-slate-500">Between {g.prefix}{g.betweenAfter} &amp; {g.prefix}{g.betweenBefore}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === 'duplicates' && (
              <div className="classic-erp-frame flex flex-col gap-2 text-[11px]">
                <p className="text-slate-600">
                  Lists entries that look saved twice: same party, same day and same amount (Mill Issue: same lot and quantity).
                  Nothing is deleted here. Check each group and delete the extra entry from its own screen.
                </p>
                <button type="button" className="classic-erp-btn btn-blue w-fit" onClick={runDuplicateScan} disabled={loading}>Scan for Duplicates</button>
                {dups && (dups.totalGroups === 0 ? (
                  <div className="text-green-700 font-bold">✓ No duplicate entries found</div>
                ) : (
                  <>
                    <div className="font-bold">
                      {dups.totalGroups} group(s) found
                      {dups.likelyDoubleSaves > 0 && <span className="text-red-700"> — {dups.likelyDoubleSaves} saved within a few minutes of each other (most likely one entry saved twice)</span>}
                    </div>
                    <div className="overflow-auto max-h-96 border border-slate-300">
                      <table className="w-full text-[10px] border-collapse">
                        <thead className="bg-slate-100 sticky top-0">
                          <tr>
                            <th className="p-1 text-left">Type</th>
                            <th className="p-1 text-left">Date</th>
                            <th className="p-1 text-left">Party</th>
                            <th className="p-1 text-right">Amount / Qty</th>
                            <th className="p-1 text-left">Entries (No — saved at)</th>
                            <th className="p-1 text-left">Why</th>
                          </tr>
                        </thead>
                        <tbody>
                          {dups.groups.map((g, i) => (
                            <tr key={i} className={`border-t ${g.likelyDoubleSave ? 'bg-red-50' : ''}`}>
                              <td className="p-1 font-bold">{g.kind}</td>
                              <td className="p-1">{g.day ? g.day.split('-').reverse().join('/') : fmtDay(g.entries[0]?.date)}</td>
                              <td className="p-1">{g.party}</td>
                              <td className="p-1 text-right">{g.amount != null ? Number(g.amount).toFixed(2) : g.qty}</td>
                              <td className="p-1">
                                {g.entries.map((e) => (
                                  <div key={String(e.id)}>{e.no || e.supplierBillNo || '-'}{e.challanNo ? ` (Chl ${e.challanNo})` : ''} — {fmtTime(e.createdAt)}</div>
                                ))}
                              </td>
                              <td className="p-1">{g.reason}{g.likelyDoubleSave ? ' · saved twice?' : ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ))}
              </div>
            )}
          </div>

          <div className="classic-erp-form-footer flex-wrap">
            <button type="button" className="classic-erp-btn" onClick={onClose}>Exit</button>
          </div>
        </div>
      )}
    </ErpWindowedModal>
  );
};

export default SystemUtilitiesModal;
