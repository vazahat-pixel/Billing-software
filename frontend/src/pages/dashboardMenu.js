import { buildReportsMenuItems, JSM_OTHERS_TREE } from '../utils/reportTree.js';
import { showDevTools } from '../utils/showDevTools.js';

/**
 * The menu bar of the Dashboard, section by section. One definition serves two readers: the
 * Dashboard (real actions) and the admin's plan editor, which lists every entry so a plan can switch
 * any of them off (see menuCatalog.js). Pass the Dashboard's own functions in `h`.
 */
export function buildMenuData(h) {
   const {
      toggleModal, setModals, openGenericMaster, openJournal, openNote, openReturn, openOrder, setJsmReportForm, setProductionEngineTab, openReportLeaf, openReportsHub, openReportExternal, refreshAllData, openSettings, openRecordsHub, openCompanyPanel, showRecordsHub, toast,
   } = h;
   return {
      // Same order, groups (separatorBefore) and sub-menus as JSM's Master menu; masters JSM does not
      // have, and Bulk Import, sit at the end of OtherMaster.
      Master: [
         { label: 'Account', key: 'accountMaster' },
         { label: 'Account Main Group', action: () => toggleModal('accountGroupMaster', true) },
         { label: 'Account Head', action: () => toggleModal('accountGroupMaster', true) },
         { label: 'Book Master', key: 'bookMaster' },
         { label: 'Book Type', action: () => openGenericMaster('BookType') },
         { label: 'Item', key: 'itemMaster', separatorBefore: true },
         { label: 'Item Group', action: () => openGenericMaster('ItemGroup') },
         { label: 'Unit', action: () => openGenericMaster('Unit') },
         { label: 'Item TaxSlab', action: () => openGenericMaster('ItemTaxSlab') },
         { label: 'Station', action: () => openGenericMaster('City'), separatorBefore: true },
         { label: 'Transport', action: () => openGenericMaster('Transport') },
         { label: 'Type', action: () => openGenericMaster('Type') },
         {
            label: 'OtherMaster',
            children: [
               { label: 'Party Bank', action: () => openGenericMaster('PartyBank') },
               { label: 'Online Key List', action: () => openGenericMaster('OnlineKeys') },
               { label: 'AreaMaster', action: () => openGenericMaster('Area') },
               { label: 'Colour Master', action: () => openGenericMaster('Color') },
               { label: 'Size Master', action: () => openGenericMaster('Size') },
               { label: 'Party+Station Master', action: () => openGenericMaster('City') },
               { label: 'Date+Item Rate Master', action: () => toggleModal('itemMaster', true) },
               {
                  label: 'More Masters',
                  separatorBefore: true,
                  children: [
               { label: 'Design', action: () => openGenericMaster('Design') },
               { label: 'Quality', action: () => openGenericMaster('Quality') },
               { label: 'Pattern', action: () => openGenericMaster('Pattern') },
               { label: 'Brand', action: () => openGenericMaster('Brand') },
               { label: 'Shade', action: () => openGenericMaster('Shade') },
               { label: 'Process', action: () => openGenericMaster('Process') },
               { label: 'Machine', action: () => openGenericMaster('Machine') },
               { label: 'Department', action: () => openGenericMaster('Department') },
               { label: 'Payment Terms', action: () => openGenericMaster('PaymentTerms') },
               { label: 'Currency', action: () => openGenericMaster('Currency') },
               { label: 'Warehouse', action: () => setModals(prev => ({ ...prev, warehouseMaster: true })) },
               { label: 'Job Worker', action: () => setModals(prev => ({ ...prev, jobWorker: true })) },
               { label: 'Other Master', action: () => openGenericMaster('OtherMaster') },
               { label: 'Bulk Import (Excel / CSV)', action: () => setModals(prev => ({ ...prev, dataImport: true, dataImportEntity: 'auto' })), separatorBefore: true },
                  ],
               },
            ],
         },
         {
            label: 'Lastyear BillEntry',
            separatorBefore: true,
            children: [
               { label: 'Sales', key: 'sales' },
               { label: 'Purchase', key: 'purchase' },
               { label: 'Process', key: 'millRec' },
               { label: 'JobWork', key: 'jobIssue' },
               { label: 'Jv Expense', action: () => openJournal() },
               { label: 'Mill Issue Lot', key: 'millIssue' },
               { label: 'JobWork Issue Lot', key: 'jobIssue' },
               { label: 'Grey Purchase Lot', key: 'purchase' },
               { label: 'UnAdjust Entry Status', action: () => setModals(prev => ({ ...prev, outstanding: true })) },
               { label: 'Old Bills (List)', action: () => openRecordsHub('sales'), separatorBefore: true },
            ],
         },
         { label: 'Opening Balance', action: () => setModals(prev => ({ ...prev, openingBalance: true })) },
         { label: 'Opening StockEntry', action: () => setModals(prev => ({ ...prev, openingStock: true })) },
         {
            label: 'Merge Event',
            separatorBefore: true,
            children: [
               { label: 'Merge Account', action: () => setModals(prev => ({ ...prev, mergeMaster: true, mergeEntity: 'party' })) },
               { label: 'Merge Item', action: () => setModals(prev => ({ ...prev, mergeMaster: true, mergeEntity: 'item' })) },
               { label: 'Merge Station', action: () => setModals(prev => ({ ...prev, mergeMaster: true, mergeEntity: 'station' })) },
               { label: 'Merge Transport', action: () => setModals(prev => ({ ...prev, mergeMaster: true, mergeEntity: 'transport' })) },
               { label: 'Party Bank', action: () => openGenericMaster('PartyBank') },
            ],
         },
         { label: 'Item Rate Master', action: () => toggleModal('itemMaster', true) },
         { label: 'Import Data (JSM / Excel)', action: () => setModals(prev => ({ ...prev, dataImport: true, dataImportEntity: 'auto' })), separatorBefore: true },
      ],
      Transaction: [
         { label: 'Sales', key: 'sales' },
         { label: 'Purchase', key: 'purchase' },
         { label: 'Cash Book', action: () => toggleModal('cashBook', true) },
         { label: 'Bank Book', action: () => toggleModal('bankBook', true) },
         { label: 'Bank Receipt', action: () => toggleModal('receipt', true) },
         { label: 'Bank Payment', action: () => toggleModal('payment', true) },
         { label: 'Cash Receipt', action: () => toggleModal('cashReceipt', true) },
         { label: 'Cash Payment', action: () => toggleModal('cashPayment', true) },
         { label: 'Voucher Entry', action: () => setModals(prev => ({ ...prev, contraVoucher: true })) },
         { label: 'Journal (GST)', action: () => openJournal() },
         { label: 'Debit Note On Purchase - GSTR2', action: () => openNote('Debit', 'Purchase') },
         { label: 'Credit Note On Purchase - GSTR2', action: () => openNote('Credit', 'Purchase') },
         { label: 'Debit Note On Sales - GSTR1', action: () => openNote('Debit', 'Sales') },
         { label: 'Credit Note On Sales - GSTR1', action: () => openNote('Credit', 'Sales') },
         { label: 'Tds Entry', action: () => setModals(prev => ({ ...prev, tdsEntry: true })) },
         { label: 'Sales Return', action: () => openReturn('Sales') },
         { label: 'Purchase Return', action: () => openReturn('Purchase') },
         // JSM: after the returns — Purchase Order, Sales Order (Order / Challan / Order Report), Stock Tansfer (Jv)
         { label: 'Purchase Order', action: () => openOrder('Purchase'), separatorBefore: true },
         {
            label: 'Sales Order',
            children: [
               { label: 'Order', action: () => openOrder('Sales') },
               { label: 'Challan', action: () => setModals(prev => ({ ...prev, salesEngine: true, salesEngineTab: 'Challan' })) },
               { label: 'Order Report', action: () => setJsmReportForm('Rpt_Sales_Order_Detail_Report') },
            ],
         },
         { label: 'Stock Tansfer (Jv)', action: () => setModals(prev => ({ ...prev, inventoryEngine: true, inventoryEngineTab: 'Transfer' })) },
      ],
      Inventory: [
         { label: 'Issue', key: 'millIssue' },
         { label: 'Issue Multiple', action: () => setModals(prev => ({ ...prev, issueMultiple: true })) },
         { label: 'Receipt', key: 'millRec' },
         { label: 'LotNo Entry', action: () => setModals(prev => ({ ...prev, lotNoEntry: true })) },
         { label: 'Work Process', action: () => { setProductionEngineTab('Mapping'); setModals(prev => ({ ...prev, productionEngine: true })); } },
         { label: 'Job Issue', key: 'jobIssue' },
         { label: 'Job Receive', key: 'jobRec' },
         { label: 'Update Job', key: 'updateJob' },
         { label: 'Production', action: () => { setProductionEngineTab('Board'); setModals(prev => ({ ...prev, productionEngine: true })); } },
         { label: 'Cutting Entry', action: () => setModals(prev => ({ ...prev, cuttingEntry: true })) },
         { label: 'Beam Entry', action: () => setModals(prev => ({ ...prev, beamEntry: true })) },
         { label: 'Stock Ledger', key: 'inventoryPage' },
      ],
      // As JSM: GST returns sit under Reports > Gst Reports (no separate GST menu), and the
      // outstanding / daily / master-list reports under Others Reports.
      Reports: [
         ...buildReportsMenuItems({
            openLeaf: openReportLeaf,
            openHub: openReportsHub,
            openExternal: openReportExternal,
         }).filter((i) => i.label !== 'All Reports Hub'),
      ],
      // JSM's own Others Reports menu, entry for entry (utils/jsmMenuTree.js), with this
      // software's own two extras after it.
      'Others Reports': [
         ...buildReportsMenuItems({
            nodes: JSM_OTHERS_TREE,
            hub: false,
            openLeaf: openReportLeaf,
            openHub: openReportsHub,
            openExternal: openReportExternal,
         }),
         { label: 'All Reports Hub', action: () => openReportsHub('summary'), separatorBefore: true },
         { label: 'CA Desk', key: 'caDashboard' },
      ],
      Advanced: [
         { label: 'Purchase Order / GRN', action: () => setModals(prev => ({ ...prev, purchaseEngine: true })) },
         { label: 'Sales Order / Challan', action: () => setModals(prev => ({ ...prev, salesEngine: true, salesEngineTab: null })) },
         { label: 'Inventory Engine', action: () => setModals(prev => ({ ...prev, inventoryEngine: true, inventoryEngineTab: null })) },
         { label: 'Production Engine', action: () => setModals(prev => ({ ...prev, productionEngine: true })) },
         { label: 'Business Automation', action: () => setModals(prev => ({ ...prev, automationEngine: true })) },
         { label: 'Enterprise Platform', action: () => setModals(prev => ({ ...prev, enterprisePlatform: true })) },
         { label: 'Infrastructure & Security', action: () => setModals(prev => ({ ...prev, infrastructure: true })) },
         { label: 'Welcome Wizard', action: () => setModals(prev => ({ ...prev, onboardingWizard: true })) },
         { label: 'Stage 2 Ops', action: () => setModals(prev => ({ ...prev, stage2Ops: true })) },
         { label: 'Refresh All Data', action: () => refreshAllData().then(() => toast.success('All data refreshed.')) },
      ],
      Utilities: [
         {
            label: 'Backup',
            action: () => {
               if (showDevTools()) {
                  setModals(prev => ({ ...prev, infrastructure: true }));
               } else {
                  toast.info('Backup is managed by your admin or the desktop installer — not from this screen.');
               }
            },
         },
         { label: 'Closing / UnClosing Year', action: () => setModals(prev => ({ ...prev, systemUtilities: true, utilitiesTab: 'yearClose' })) },
         { label: 'New A/c. Year ( Manual )', action: () => setModals(prev => ({ ...prev, systemUtilities: true, utilitiesTab: 'newYear' })) },
         { label: 'MisMatch Data Scanner', action: () => setModals(prev => ({ ...prev, systemUtilities: true, utilitiesTab: 'mismatch' })) },
         { label: 'Missing Series', action: () => setJsmReportForm('Stp_Missing_Sl_Cb_Entry') },
         { label: 'Update Main Account Master', action: () => toggleModal('accountMaster', true) },
         { label: 'Gst Updation', action: () => toggleModal('caDashboard', true) },
         { label: 'Data Import & Migration Assistant', action: () => setModals(prev => ({ ...prev, dataImport: true, dataImportEntity: 'auto' })) },
         { label: 'Download Desktop App (.exe)', action: () => setModals(prev => ({ ...prev, downloadDesktop: true })) },
         { label: 'Application Sync', action: () => refreshAllData().then(() => toast.success('All data refreshed.')) },
      ],
      'Setup System': [
         {
            label: 'Setting',
            children: [
               { label: 'Menu Setup', action: () => openSettings('modules') },
               { label: 'Customize Settings', action: () => openSettings('features') },
               { label: 'Add/Less Setup', action: () => openSettings('custom') },
               { label: 'Printer Setting', action: () => openSettings('print') },
               { label: 'Terms & Condition', action: () => openSettings('vouchers') },
               { label: 'Add Column In Reports', action: () => openSettings('reports') },
               { label: 'Sp Find Column Setting', action: () => openSettings('columns') },
               { label: 'Change PassWord', action: () => openSettings('users'), separatorBefore: true },
               { label: 'App Lock (PIN)', action: () => openSettings('appLock') },
               { label: 'Desktop-only Entries', action: () => openSettings('desktopOnly') },
               { label: 'Theme', action: () => openSettings('appearance') },
            ],
         },
         { label: 'Extra Event', action: () => openSettings('notificationRules') },
         { label: 'Extra Event DetailData', action: () => openSettings('notificationRules') },
         { label: 'User Setup', action: () => openSettings('users') },
         { label: 'Company Info', action: () => openSettings('companyInfo'), separatorBefore: true },
         { label: 'CA Access', action: () => openSettings('caAccess') },
      ],
      Records: showRecordsHub ? [
         { label: 'All Records Hub', action: () => openRecordsHub('accounts') },
         { label: 'Sales Records', action: () => openRecordsHub('sales') },
         { label: 'Purchase Records', action: () => openRecordsHub('purchases') },
         { label: 'Job Work Records', action: () => openRecordsHub('jobs') },
         { label: 'Party Records', action: () => openRecordsHub('parties') },
         { label: 'Item Records', action: () => openRecordsHub('items') }
      ] : [],
      Company: [
         { label: 'Change Company -F3', action: () => openCompanyPanel('list') },
         { label: 'Change Year -F2', action: () => openCompanyPanel('year') },
         { label: 'Company Master', action: () => openCompanyPanel('master') },
         { label: 'Information', action: () => openCompanyPanel('info') },
      ]
   };
}

// JSM's black quick toolbar under the menu bar.
export const JSM_TOOLBAR = [
   { id: 'sales', hotkey: '1', label: 'Sales', title: 'Sales Invoice' },
   { id: 'purchase', hotkey: '2', label: 'Pur', title: 'Purchase Invoice' },
   { id: 'receipt', hotkey: '3', label: 'Rec', title: 'Bank / Cash Receipt' },
   { id: 'payment', hotkey: '4', label: 'Pay', title: 'Bank / Cash Payment' },
   { id: 'ledger', label: 'Ledger', title: 'Account Ledger' },
   { id: 'zTrial', hotkey: 'Z', label: 'Trail', title: 'Trial Balance' },
   { id: 'millIssue', hotkey: '5', label: 'M.Iss', title: 'Mill Issue' },
   { id: 'millRec', hotkey: '6', label: 'M.Rec', title: 'Mill Receipt' },
   { id: 'jobIssue', hotkey: '7', label: 'J.Iss', title: 'Job Issue' },
   { id: 'jobRec', hotkey: '8', label: 'J.Rec', title: 'Job Receipt' },
   { sep: 'sep1' },
   { id: 'outstanding', hotkey: '9', label: 'Debt O/s', title: 'Debtors Outstanding' },
   { id: 'help', hotkey: 'F10', label: 'Help', title: 'Keyboard help' },
   { id: 'update', label: 'Update', title: 'Refresh all data', small: true },
   { id: 'helpKeys', label: 'Help', title: 'Keyboard help', small: true },
   { id: 'eway', label: 'E-Way', title: 'E-Way Bill', small: true },
   { id: 'desk', label: 'Desk', title: 'CA Desk', small: true },
   { id: 'settings', label: 'Settings', title: 'Company Settings (Setup System)', small: true },
];

// JSM's desk icons on the right of the main screen.
export const DESK_ICONS = [
  { id: 'gst3bMonthly', label: '3B MONTHLY', glyph: '₹' },
  { id: 'gstr1', label: 'GSTR-1', glyph: '🧾' },
  { id: 'gst2bMatching', label: '2B MATCHING', glyph: '⚖' },
  { id: 'gst3bDetail', label: '3B DETAIL', glyph: '📋' },
  { id: 'gstr1Errorchek', label: 'R-1 ERRORCHEK', glyph: '🔍' },
];

// ---------------------------------------------------------------------------
// Plan menu control: the admin switches entries off per plan (Plan.features.menuOff, a list of ids).
// An id is the path of labels ("Transaction > Sales"); the toolbar and desk icons use their own ids.
// Anything not in the list stays on, so a new menu entry is on in every existing plan.
// ---------------------------------------------------------------------------

/** Menu bar sections the plan can switch off, in JSM's order (Company / year switching always stays). */
export const PLAN_MENU_SECTIONS = ['Master', 'Transaction', 'Inventory', 'Reports', 'Others Reports', 'Utilities', 'Setup System', 'Records'];
export const TOOLBAR_SECTION = 'Quick Toolbar';
export const DESK_SECTION = 'Desk Icons';

export const menuPathId = (parts) => parts.map((p) => String(p).trim()).join(' > ');
export const toolbarId = (id) => menuPathId([TOOLBAR_SECTION, id]);
export const deskIconId = (id) => menuPathId([DESK_SECTION, id]);

/** Drops the entries the plan switched off; a folder left empty goes too. */
export function menuOffFilter(items, parents, offSet) {
   if (!offSet || offSet.size === 0) return items;
   const out = [];
   for (const item of items || []) {
      if (!item || !item.label) { out.push(item); continue; }
      const path = [...parents, item.label];
      if (offSet.has(menuPathId(path))) continue;
      if (Array.isArray(item.children) && item.children.length) {
         const children = menuOffFilter(item.children, path, offSet);
         if (!children.length) continue;
         out.push({ ...item, children });
      } else {
         out.push(item);
      }
   }
   return out;
}

const noop = () => {};
const catalogHandlers = new Proxy({}, { get: (_t, key) => (key === 'showRecordsHub' ? true : noop) });

const toNodes = (items, parents) => (items || [])
   .filter((i) => i && i.label)
   .map((i) => {
      const path = [...parents, i.label];
      const node = { id: menuPathId(path), label: i.label };
      if (Array.isArray(i.children) && i.children.length) node.children = toNodes(i.children, path);
      if (i.key) node.key = i.key;
      return node;
   });

/** Every entry the plan editor offers: menu bar sections, then the quick toolbar and the desk icons. */
export function buildMenuCatalog() {
   const data = buildMenuData(catalogHandlers);
   const sections = PLAN_MENU_SECTIONS
      .filter((s) => Array.isArray(data[s]) && data[s].length)
      .map((s) => ({ id: menuPathId([s]), label: s, children: toNodes(data[s], [s]) }));
   // The black side bar (1 Sales, 2 Pur, …) comes first, as the client sees it; ids keep the old section name.
   sections.unshift({
      id: TOOLBAR_SECTION,
      label: 'Side Bar (1 Sales, 2 Pur …)',
      children: JSM_TOOLBAR.filter((t) => !t.sep).map((t) => ({
         id: toolbarId(t.id),
         label: `${t.hotkey && !t.small ? `${t.hotkey} ` : ''}${t.label}  (${t.title})`,
         key: t.id,
      })),
   });
   sections.push({
      id: DESK_SECTION,
      label: DESK_SECTION,
      children: DESK_ICONS.map((d) => ({ id: deskIconId(d.id), label: d.label, key: d.id })),
   });
   return sections;
}

/** Every id under a node, the node itself included. */
export function catalogIds(node) {
   const ids = [node.id];
   for (const c of node.children || []) ids.push(...catalogIds(c));
   return ids;
}

/**
 * Screens whose every way in (menu entries with that screen, toolbar button, desk icon) is switched
 * off: their keyboard shortcuts must not open them either.
 */
export function blockedScreenKeys(offSet) {
   if (!offSet || offSet.size === 0) return new Set();
   const seen = new Map(); // key -> all off so far
   const walk = (nodes, ancestorsOff) => {
      for (const n of nodes) {
         const off = ancestorsOff || offSet.has(n.id);
         if (n.key) seen.set(n.key, (seen.get(n.key) ?? true) && off);
         if (n.children) walk(n.children, off);
      }
   };
   walk(buildMenuCatalog(), false);
   return new Set([...seen].filter(([, allOff]) => allOff).map(([k]) => k));
}

// ---------------------------------------------------------------------------
// Module control: a module the admin switched off (in the plan or in Module Control) takes its entries
// off the screen everywhere: menu bar, side bar, desk icons, hubs, search and shortcut keys.
// ---------------------------------------------------------------------------

/** Modules each screen belongs to; all of them must be on. A screen not listed is always shown. */
export const SCREEN_MODULES = {
   sales: ['sales'], visit: ['sales'], salesEngine: ['sales'],
   purchase: ['purchase'], purchaseEngine: ['purchase'],
   receipt: ['accounting'], payment: ['accounting'], cashReceipt: ['accounting'], cashPayment: ['accounting'],
   cashBook: ['accounting'], bankBook: ['accounting'], bankRecon: ['accounting'], contraVoucher: ['accounting'],
   journal: ['accounting'], tdsEntry: ['accounting'], openingBalance: ['accounting'],
   ledger: ['accounting'], zTrial: ['accounting'], finalReport: ['accounting'], fasCheck: ['accounting'],
   millIssue: ['jobWork'], millRec: ['jobWork'], jobIssue: ['jobWork'], jobRec: ['jobWork'], updateJob: ['jobWork'],
   issueMultiple: ['jobWork'], lotNoEntry: ['jobWork'], productionEngine: ['jobWork'], cuttingEntry: ['jobWork'],
   beamEntry: ['jobWork'], jobWorker: ['jobWork'],
   inventoryPage: ['inventory'], inventoryEngine: ['inventory'], stockLedger: ['inventory'],
   gstr1: ['gst'], gstr2: ['gst'], gstr9: ['gst'], gstReports: ['gst'], gst2bMatching: ['gst'], gst3bMonthly: ['gst'],
   gst3bDetail: ['gst'], gstr1Errorchek: ['gst'], gstCompliance: ['gst'], gstinReports: ['gst'], ewayBill: ['gst'],
   caDashboard: ['gst'], eway: ['gst'], desk: ['gst'], // eway, desk: side bar buttons
   outstanding: ['reports'], reportsHub: ['reports'],
   accountMaster: ['masters'], accountGroupMaster: ['masters'], itemMaster: ['masters'], bookMaster: ['masters'],
   genericMaster: ['masters'], warehouseMaster: ['masters'], mergeMaster: ['masters'], openingStock: ['masters'],
};

/** Records Hub tab -> modules. */
export const RECORD_TAB_MODULES = {
   accounts: ['masters'], items: ['masters'], books: ['masters'], inventory: ['inventory'],
   sales: ['sales'], salesOrders: ['sales'], visits: ['sales'], purchases: ['purchase'], purchaseOrders: ['purchase'],
   millIssue: ['jobWork'], millReceive: ['jobWork'], jobs: ['jobWork'],
   receipts: ['accounting'], payments: ['accounting'], notes: ['accounting'],
   salesReturns: ['accounting', 'sales'], purchaseReturns: ['accounting', 'purchase'],
};

const REPORT_LABEL_MODULES = [
   [/gst|\b3b\b/i, 'gst'],
   [/^fas |final ?reports|\btds\b|\btcs\b|bank|cash|rec\/pay|voucher|balance/i, 'accounting'],
   [/process|job ?work|\bmill\b|cutting/i, 'jobWork'],
   [/sales|debitor/i, 'sales'],
   [/purchase|creditor/i, 'purchase'],
   [/stock|at shp|at shop|item ledger/i, 'inventory'],
];

/** Modules of a report, from its place in the report menu (labels below "Reports" / "Others Reports"). */
export function reportPathModules(labels) {
   for (const label of labels) {
      const hit = REPORT_LABEL_MODULES.find(([rx]) => rx.test(String(label)));
      if (hit) return hit[1] === 'gst' ? ['gst'] : ['reports', hit[1]];
   }
   return ['reports'];
}

let entryNeeds = null;
/** What every menu entry opens (id -> { modules, screens }), read by running its action on recording handlers. */
function menuEntryNeeds() {
   if (entryNeeds) return entryNeeds;
   let hit;
   const screen = (key) => { hit.screens.add(key); (SCREEN_MODULES[key] || []).forEach((m) => hit.modules.add(m)); };
   const modules = (list) => (list || []).forEach((m) => hit.modules.add(m));
   const side = (type) => (type === 'Purchase' ? 'purchase' : 'sales');
   const report = () => { hit.report = true; };
   const recorders = {
      showRecordsHub: true,
      toast: new Proxy({}, { get: () => noop }),
      toggleModal: (key) => screen(key),
      setModals: (next) => Object.entries(typeof next === 'function' ? next({}) : next || {}).forEach(([k, v]) => { if (v === true) screen(k); }),
      openGenericMaster: () => screen('genericMaster'),
      openJournal: () => screen('journal'),
      openNote: (_type, noteSide) => modules(['accounting', side(noteSide)]),
      openReturn: (type) => modules(['accounting', side(type)]),
      openOrder: (type) => modules([side(type)]),
      openRecordsHub: (tab) => modules(tab === 'accounts' ? [] : RECORD_TAB_MODULES[tab] || ['masters']),
      setJsmReportForm: report, openReportLeaf: report, openReportsHub: report, openReportExternal: report,
      refreshAllData: () => ({ then: noop }),
   };
   const data = buildMenuData(new Proxy(recorders, { get: (t, k) => (k in t ? t[k] : noop) }));
   const map = new Map();
   const walk = (items, path) => (items || []).forEach((i) => {
      if (!i?.label) return;
      const here = [...path, i.label];
      if (i.children?.length) { walk(i.children, here); return; }
      hit = { modules: new Set(), screens: new Set(), report: false };
      if (i.key) screen(i.key);
      else if (i.action) { try { i.action(); } catch { /* needs the running app (Backup): stays shown */ } }
      const inReports = path[0] === 'Reports' || path[0] === 'Others Reports';
      if (hit.report || (inReports && !hit.modules.size)) modules(reportPathModules(here.slice(1)));
      map.set(menuPathId(here), { modules: [...hit.modules], screens: [...hit.screens] });
   });
   Object.entries(data).forEach(([section, items]) => walk(items, [section]));
   entryNeeds = map;
   return map;
}

/** Modules one menu entry needs, by its path id ("Transaction > Bank Receipt" -> ["accounting"]). */
export const menuEntryModules = (id) => menuEntryNeeds().get(id)?.modules || [];

/** Drops the entries whose module or screen is off; a folder left empty goes too. */
export function moduleOffFilter(items, parents, isModuleOn, isScreenOn = () => true) {
   const needs = menuEntryNeeds();
   const walk = (list, path) => (list || []).map((item) => {
      if (!item?.label) return item;
      const here = [...path, item.label];
      if (item.children?.length) {
         const children = walk(item.children, here);
         return children.length ? { ...item, children } : null;
      }
      const need = needs.get(menuPathId(here));
      return !need || (need.modules.every(isModuleOn) && need.screens.every(isScreenOn)) ? item : null;
   }).filter(Boolean);
   return walk(items, parents);
}

// ---------------------------------------------------------------------------
// Plan editor: the module switches and the menu ticks work together.
// ---------------------------------------------------------------------------

/** Modules a node of the plan editor's list needs (side bar buttons and desk icons go by their screen). */
export const catalogNodeModules = (node) => (
   node.id.startsWith(`${TOOLBAR_SECTION} > `) || node.id.startsWith(`${DESK_SECTION} > `)
      ? SCREEN_MODULES[node.key] || []
      : menuEntryModules(node.id)
);

/** The entries a module brings, given the plan's module switches: [{ id, chain, own }], chain = its folders, own = needs no other module. */
function moduleEntries(modules, moduleKey) {
   const out = [];
   const walk = (nodes, chain) => (nodes || []).forEach((n) => {
      if (n.children) { walk(n.children, [...chain, n.id]); return; }
      const need = catalogNodeModules(n);
      if (need.includes(moduleKey) && need.every((m) => m === moduleKey || modules?.[m] !== false)) out.push({ id: n.id, chain, own: need.length === 1 });
   });
   buildMenuCatalog().forEach((s) => walk(s.children, []));
   return out;
}

/**
 * The module is on but its working menus are all ticked off, so the client cannot reach it.
 * Judged by the module's own entries in the side bar, Transaction, Inventory and report menus: the side
 * entries under Master (Lastyear BillEntry > Sales) or Records, or a report shared with another module,
 * do not make Sales usable. A module with no such entry is judged by all it has.
 */
export function moduleMenusAllOff(menuOff, modules, moduleKey) {
   const off = new Set(menuOff || []);
   const entries = off.size ? moduleEntries(modules, moduleKey) : [];
   const main = entries.filter((e) => e.own && !/^(Master|Records) > /.test(e.id));
   const judged = main.length ? main : entries;
   return judged.length > 0 && judged.every((e) => off.has(e.id) || e.chain.some((id) => off.has(id)));
}

/** menuOff with the module's menus (and the folders they sit in) ticked on; everything else as it was. */
export function withModuleMenusOn(menuOff, modules, moduleKey) {
   const off = new Set(menuOff || []);
   moduleEntries(modules, moduleKey).forEach((e) => [e.id, ...e.chain].forEach((id) => off.delete(id)));
   return [...off].sort();
}

/** Every id the plan can switch off. */
export const ALL_MENU_IDS = buildMenuCatalog().flatMap((s) => s.children.flatMap(catalogIds));
