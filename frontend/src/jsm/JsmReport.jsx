import { workingPeriod } from '../utils/workingPeriod';
import React, { useEffect, useRef, useState } from 'react';
import ErpWindowedModal from '../components/erp/ErpWindowedModal';
import JsmFormDialog from './JsmFormDialog';
import JsmGridReport from './JsmGridReport';
import JsmGridReportsTwoColumn from './JsmGridReportsTwoColumn';
import { JSM_REPORTS } from './reports';
import { jsmReportApi } from '../api/jsmReport.api';
import JsmPickDialog from './JsmPickDialog';
import { picksFor, screenGrid, screenParams } from './screenPicks';
import { toDisplayDate } from './winforms';
import './jsm.css';

let blueprintPromise;
const loadBlueprint = () => {
  blueprintPromise ||= Promise.all([import('./blueprint/forms.json'), import('./blueprint/layouts.json')])
    .then(([f, l]) => ({ forms: f.default, layouts: l.default }));
  return blueprintPromise;
};

function financialYear() {
  // JSM opens a report "From the chosen year's 01/04 To today", and To that year's 31/03 once it is over.
  const p = workingPeriod();
  return {
    fyFrom: toDisplayDate(p.from),
    fyTo: toDisplayDate(p.to),
    fyEnd: toDisplayDate(p.end),
    // for the screens JSM opens on the current date rather than on the year's range ("AsOn Date", "Current Date")
    today: toDisplayDate(p.today),
  };
}

export function hasJsmReport(formName) {
  return Boolean(JSM_REPORTS[formName]);
}

/** A JSM report: its parameter screen, then JSM's "Report Control" grid. */
export default function JsmReport({ formName, isOpen, onClose, companyName = '', companyAddress = '', onOpenRow, onOpenLedger }) {
  const config = JSM_REPORTS[formName];
  // Two menu entries can share one JSM form (a register's Summary and Detail): the config then
  // names which blueprint screen to draw and which backend report to ask.
  const screenForm = config?.blueprintForm || formName;
  const apiForm = config?.apiForm || formName;
  const [blueprint, setBlueprint] = useState(null);
  const [lists, setLists] = useState({});
  const [rawOptions, setRawOptions] = useState({});
  const [state, setState] = useState({});
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);
  // Where the user was in the result (line, scroll, closed groups, hidden columns). Opening a ledger from the
  // report docks this window and unmounts the grid; coming back must land on the same line (JSM does).
  const viewRef = useRef({});
  // Print / File on the parameter screen: the result opens and goes straight to the printer / a PDF.
  const [autoAction, setAutoAction] = useState(null);
  // The tick-list window a combo opened (Book "2-Selected", Company, Category Wise), and the box to go on from.
  const [pick, setPick] = useState(null);
  const [resume, setResume] = useState(null);
  const openedRef = useRef({}); // the screen as it opened, to tell an option the user switched off

  useEffect(() => {
    if (!isOpen || !config) return;
    let live = true;
    setResult(null);
    setError('');
    setPick(null);
    const first = config.defaults(financialYear());
    openedRef.current = first;
    setState(first);
    loadBlueprint().then((bp) => live && setBlueprint(bp));
    // Pre-populate empty arrays for all declared lists immediately so no blank gray boxes appear while loading
    const initialLists = {};
    for (const lv of Object.keys(config.lists || {})) initialLists[lv] = [];
    setLists(initialLists);
    jsmReportApi.options(apiForm)
      .then((opts) => {
        if (!live) return;
        setRawOptions(opts || {});
        if (config.optionDefaults) setState((s) => ({ ...s, ...config.optionDefaults(opts || {}, s) }));
        const next = {};
        for (const [lv, key] of Object.entries(config.lists || {})) next[lv] = opts?.[key] || [];
        setLists(next);
      })
      .catch((e) => live && setError(e?.message || 'Could not load lists'));
    return () => { live = false; };
  }, [isOpen, formName, config, apiForm]);

  if (!isOpen || !config) return null;
  const form = blueprint?.forms?.[screenForm];
  // A few screens swap a list on a radio button (Account / Acc Head): the config picks it from the state.
  const shownLists = config.dynamicLists ? { ...lists, ...config.dynamicLists(state, rawOptions) } : lists;

  // Some JSM tabs (Salesman, Area, MSME Type, ...) hold a tick-list this software has no data for. Drawn
  // as is, they are empty boxes with dead checkboxes, so such a tab is left out — but only when it holds
  // nothing except lists we do not fill, and never the last tab standing.
  const deadTabs = (() => {
    if (!form) return {};
    const wired = new Set(Object.keys(config.lists || {}));
    if (config.dynamicLists) Object.keys(config.dynamicLists(state, rawOptions) || {}).forEach((k) => wired.add(k));
    const byName = new Map(form.controls.map((c) => [c.name, c]));
    const byParent = new Map();
    for (const c of form.controls) {
      if (!byParent.has(c.parent)) byParent.set(c.parent, []);
      byParent.get(c.parent).push(c);
    }
    const under = (name) => (byParent.get(name) || []).flatMap((k) => [k, ...under(k.name)]);
    const isList = (c) => c.type === 'ListView' || /DataGridView$/.test(c.type);
    const inert = /^(Label|Panel|GroupBox|TabPage|ColumnHeader|ToolTip)$|ColumnHeader|DataGridView.+Column/;
    const hidden = {};
    for (const tab of form.controls.filter((c) => c.type === 'TabControl')) {
      const pages = (byParent.get(tab.name) || []).filter((c) => c.type === 'TabPage' && c.visible !== false && c.runtime?.visible !== false);
      const dead = pages.filter((p) => {
        const kids = under(p.name);
        const lists = kids.filter(isList);
        const others = kids.filter((k) => !isList(k) && !inert.test(k.type));
        return lists.length > 0 && others.length === 0 && lists.every((l) => !wired.has(l.name));
      });
      if (dead.length && dead.length < pages.length) dead.forEach((p) => { hidden[p.name] = { visible: false }; });
    }
    // The same for a stray tick-list that sits outside any tab beside lists we do fill.
    const anyWired = form.controls.some((c) => isList(c) && wired.has(c.name));
    if (anyWired) {
      const inTab = (c) => { for (let cur = byName.get(c.parent), g = 0; cur && g < 20; cur = byName.get(cur.parent), g += 1) if (cur.type === 'TabPage') return true; return false; };
      for (const c of form.controls) {
        if (c.type === 'ListView' && !wired.has(c.name) && !inTab(c)) hidden[c.name] = { visible: false };
      }
    }
    return hidden;
  })();
  const formOverrides = { ...deadTabs, ...(config.overrides ? config.overrides(state) : {}) };
  // A two-sided statement (Balance Sheet, P&L) is one company's: its company box offers the open company only.
  if (form && config.renderer === 'twoColumn') {
    const box = form.controls.find((c) => /^cbo_?company$/i.test(c.name));
    const own = (box?.runtime?.items || box?.items || []).filter((x) => /current/i.test(x)).slice(0, 1);
    if (own.length) formOverrides[box.name] = { ...formOverrides[box.name], items: own };
  }

  // A combo was left (or an item picked in it): the window JSM opens for that choice, if any.
  const onComboLeave = (control, value, { changed = false } = {}) => {
    const keys = picksFor(config, control, value);
    if (!keys.length || (!changed && state[`__picked.${control}`] === value)) return false;
    setPick({ control, value, keys });
    return true;
  };
  const pickDone = (draft) => {
    const patch = { [`__picked.${pick.control}`]: pick.value };
    if (draft) for (const [k, v] of Object.entries(draft)) patch[`__pick.${k}`] = v;
    setState((s) => ({ ...s, ...patch }));
    setPick(null);
    setResume({ control: pick.control, at: Date.now() });
  };
  const pickOptions = pick ? {
    ...rawOptions,
    companies: (rawOptions.companies || []).map((c) => ({ id: c.id, name: c.name, info: [c.year] })),
  } : null;

  // The tick-list a "Select/UnSelect All" box acts on: the one on screen. Lists sit inside tab pages
  // (only the selected page is drawn), group boxes or panels, and some are DataGridViews filled from
  // `lists`, so walk each list's parents and keep the first whose tab pages are all the selected ones.
  const activeListView = () => {
    if (!form) return undefined;
    const byName = new Map(form.controls.map((c) => [c.name, c]));
    const isShown = (c) => {
      const o = formOverrides[c.name];
      if (o && o.visible !== undefined) return o.visible;
      if (c.runtime?.visible != null) return c.runtime.visible; // null = not captured
      return c.visible !== false;
    };
    const drawn = (c) => {
      for (let cur = c, guard = 0; cur && guard < 20; cur = byName.get(cur.parent), guard += 1) {
        if (!isShown(cur)) return false;
        if (cur.type === 'TabPage') {
          const tab = byName.get(cur.parent);
          const pages = form.controls
            .filter((k) => k.type === 'TabPage' && k.parent === tab?.name && isShown(k))
            .sort((x, y) => Number(x.name.match(/(\d+)$/)?.[1] ?? 999) - Number(y.name.match(/(\d+)$/)?.[1] ?? 999));
          const active = state[`${tab?.name}.__tab`] || pages[0]?.name;
          if (cur.name !== active) return false;
        }
      }
      return true;
    };
    return form.controls.find((c) => (c.type === 'ListView' || /DataGridView$/.test(c.type))
      && Array.isArray(shownLists[c.name]) && drawn(c))?.name;
  };

  // Most JSM report screens name their two buttons btn_screen and btn_exit; a few name them
  // something else (the Job P&L grid has Btn_Refresh / Btn_Exit), and those configs say so.
  // Print and File (Word/Excel) on a screen open the same report grid, which has its own print and export.
  const runButtons = config.runButtons || ['btn_screen', 'btn_print', 'btn_word'];
  const exitButtons = config.exitButtons || ['btn_exit'];
  const excelButtons = config.excelButtons || [];
  const browseButtons = config.browseButtons || [];

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || typeof config.onBrowseFile !== 'function') return;
    setBusy(true);
    setError('');
    try {
      const patch = await config.onBrowseFile(file, state);
      setState((s) => ({ ...s, ...(patch || {}) }));
    } catch (err) {
      setError(err?.message || 'Could not read selected file');
    } finally {
      setBusy(false);
    }
  };

  // Button names differ in case between screens (btn_exit / Btn_Exit), so compare without case.
  const isOneOf = (list, name) => list.some((x) => String(x).toLowerCase() === String(name).toLowerCase());
  const onButton = async (name, value) => {
    if (isOneOf(exitButtons, name)) { onClose?.(); return; }
    if (isOneOf(browseButtons, name)) { fileInputRef.current?.click(); return; }
    if (name === 'Check_Select_UnSelectAll') {
      const lv = activeListView();
      if (lv) setState((s) => ({ ...s, [lv]: value ? [...(shownLists[lv] || [])] : [] }));
      return;
    }
    if (isOneOf(excelButtons, name) && typeof config.onExcel === 'function') {
      setBusy(true);
      setError('');
      try {
        const res = result || await jsmReportApi.run(apiForm, screenParams(config, form, state));
        config.onExcel(res, state, companyName);
      } catch (e) {
        setError(e?.response?.data?.message || e?.message || 'Excel export failed');
      } finally {
        setBusy(false);
      }
      return;
    }
    // "Set Column": JSM opens the report's column list; here the report opens with that list showing
    const setColumn = /^btn_stp$/i.test(name);
    if (setColumn || isOneOf(runButtons, name)) {
      setBusy(true);
      setError('');
      try {
        const params = screenParams(config, form, state, setColumn ? runButtons[0] : name);
        const invoke = config.method === 'POST' ? jsmReportApi.runPost : jsmReportApi.run;
        const res = screenGrid(await invoke(apiForm, params), openedRef.current, state);
        viewRef.current = {};
        const low = String(name).toLowerCase();
        setAutoAction(setColumn ? 'columns' : low === 'btn_print' ? 'print' : low === 'btn_word' ? 'pdf' : low === 'btn_zoomin_rpt' ? 'excel' : null);
        setResult(res);
      } catch (e) {
        setError(e?.response?.data?.message || e?.message || 'Report failed');
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <>
      {browseButtons.length > 0 && (
        <input
          ref={fileInputRef}
          type="file"
          accept={config.browseAccept || '.xlsx,.xlsm,.xls,.json,.txt'}
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />
      )}
      <ErpWindowedModal
        isOpen={!result}
        onClose={onClose}
        title={config.title || form?.title || 'Report'}
        windowId={`jsm-${formName}`}
        initialSize={form?.width && form?.height ? { w: form.width + 24, h: form.height + 56 } : undefined}
      >
        {({ WindowControls }) => (
          <div className="jsm-window">
            <div className="jsm-titlebar">
              <span>{config.title || form?.runtimeTitle || form?.title}</span>
              <WindowControls />
            </div>
            {error && <div className="jsm-error">{error}</div>}
            {form ? (
              <JsmFormDialog
                form={form}
                state={state}
                onChange={setState}
                lists={shownLists}
                listInfo={Object.fromEntries(Object.entries(config.lists || {}).filter(([, key]) => key === 'parties').map(([lv]) => [lv, rawOptions?.partyInfo || {}]))}
                onButton={onButton}
                busy={busy}
                overrides={formOverrides}
                onComboLeave={onComboLeave}
                resume={resume}
                enterOrder={config.enterOrder}
              />
            ) : (
              <div style={{ padding: 16 }}>Loading…</div>
            )}
            {pick && (
              <JsmPickDialog
                key={pick.keys.join()}
                lists={pick.keys}
                options={pickOptions}
                value={Object.fromEntries(pick.keys.map((k) => [k, state[`__pick.${k}`] || []]))}
                info={rawOptions?.partyInfo}
                onDone={pickDone}
                onCancel={() => pickDone(null)}
              />
            )}
          </div>
        )}
      </ErpWindowedModal>
      <ErpWindowedModal
        isOpen={Boolean(result)}
        onClose={() => setResult(null)}
        title="Report Control"
        windowId={`jsm-grid-${formName}`}
        defaultMode="maximized"
      >
        {({ WindowControls }) => (
          <div className="jsm-window" style={{ height: '100%' }}>
            <div className="jsm-titlebar">
              <span>Report Control</span>
              <WindowControls />
            </div>
            <div style={{ flex: 1, minHeight: 0 }}>
              {config.renderer === 'twoColumn' || result?.single || (result?.left && result?.right) ? (
                <JsmGridReportsTwoColumn
                  result={result}
                  companyName={companyName}
                  companyAddress={companyAddress}
                  view={viewRef.current}
                  autoAction={autoAction}
                  onAutoDone={() => setAutoAction(null)}
                  onClose={() => setResult(null)}
                  onOpenLedger={onOpenLedger}
                />
              ) : (
                <JsmGridReport
                  result={result}
                  layouts={blueprint?.layouts}
                  fallbackColumns={config.fallbackColumns}
                  companyName={companyName}
                  companyAddress={companyAddress}
                  view={viewRef.current}
                  autoAction={autoAction}
                  onAutoDone={() => setAutoAction(null)}
                  onClose={() => setResult(null)}
                  onOpenRow={onOpenRow}
                  onOpenLedger={onOpenLedger}
                  onExcel={config.onExcel ? (res) => { config.onExcel(res, state, companyName); return true; } : undefined}
                />
              )}
            </div>
          </div>
        )}
      </ErpWindowedModal>
    </>
  );
}
