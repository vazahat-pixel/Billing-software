import React, { useState, useMemo, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
   faFileInvoiceDollar, faCartFlatbed, faMoneyCheckDollar,
   faHandHoldingDollar, faTruckArrowRight, faWarehouse,
   faScrewdriverWrench, faClipboardCheck, faChartPie,
   faChevronDown, faSync, faSearch, faBell,
   faTriangleExclamation, faUserTie,
   faRightFromBracket, faBook, faCircleQuestion, faGear,
   faRightLeft, faDesktop, faDownload
} from '@fortawesome/free-solid-svg-icons';
import useStore from '../store/useStore';
import useConfigStore from '../store/useConfigStore';
import useEntitlements from '../hooks/useEntitlements';
import PanelSwitcher from '../components/PanelSwitcher';
import OfflineIndicator from '../components/OfflineIndicator';
import FailedSyncModal from '../components/FailedSyncModal';
import ErpWindowDockTray from '../components/erp/ErpWindowDockTray';
import { yieldOtherWindows } from '../store/useWindowDockStore';
import PwaInstallPrompt from '../components/PwaInstallPrompt';
import Modal from '../components/ui/Modal';
import useUiStore from '../store/useUiStore';
import { stage8Api } from '../api/stage8.api';
import { authApi } from '../api/auth.api';
import { salesApi } from '../api/sales.api';
import { purchasesApi } from '../api/purchase.api';
import { notesApi } from '../api/masters.api';
import { focusErpWindow, minimizeErpWindow } from '../hooks/useErpWindow';
import { showDevTools, DEV_ONLY_MENU_LABELS } from '../utils/showDevTools';
import BookSelectionModal from '../components/BookSelectionModal';
import ErpKeyboardHintBar, { APP_KEYBOARD_HINTS } from '../components/erp/ErpKeyboardHintBar';
import JsmStatusBar from '../components/erp/JsmStatusBar';
import { getBooksForModule } from '../utils/defaultBooks';
import { useGlobalMasters, globalBooksFor } from '../utils/globalMasters';
import CompanySettingsModal from './settings/CompanySettingsModal';
import ReportsHub from './reports/ReportsHub';
import DataRecordsHub from './records/DataRecordsHub';
import GenericMasterModal from './masters/GenericMasterModal';
import JsmSubMasterWindow from './masters/jsm/JsmSubMasterWindow';
import { JSM_SUBMASTER_FORMS } from './masters/jsm/jsmSubMasterForms';
import WarehouseMasterModal from './masters/WarehouseMasterModal';
import MergeMasterModal from './masters/MergeMasterModal';
import OrderModal from './transactions/OrderModal';
import ReturnModal from './transactions/ReturnModal';
import NoteModal from './transactions/NoteModal';
import ContraVoucherModal from './transactions/ContraVoucherModal';
import TdsEntryModal from './transactions/TdsEntryModal';
import JournalEntryModal from './transactions/JournalEntryModal';
import OpeningBalanceModal from './masters/OpeningBalanceModal';
import OpeningStockModal from './masters/OpeningStockModal';
import { getPermissions } from '../utils/permissions';
import { useConfig } from '../context/ConfigContext';
import { isFlagEnabled } from '../utils/configHelpers';
import { toast } from '../store/useToastStore';
import { CardGridLoader, InlineLoader, TopProgressBar } from '../components/ui/loaders';
import { buildReportsMenuItems, JSM_OTHERS_TREE } from '../utils/reportTree';

// Daily-path modals — eager so click → form is instant (no blank Suspense wait)
import SalesModal from './sales/SalesModal';
import PurchaseModal from './purchase/PurchaseModal';
import CashBankBookModal from './accounting/CashBankBookModal';
import LedgerModal from './LedgerModal';
import BankReconciliationModal from './accounting/BankReconciliationModal';
import IssueModal from './jobwork/IssueModal';
import ReceiveModal from './jobwork/ReceiveModal';
import UpdateModal from './jobwork/UpdateModal';
import JobReceiptModal from './jobwork/JobReceiptModal';
import ProcessUpdateModal from './jobwork/ProcessUpdateModal';
import AccountMasterModal from './masters/AccountMasterModal';
import AccountGroupMasterModal from './masters/AccountGroupMasterModal';
import ItemMasterModal from './masters/ItemMasterModal';
import BookMasterModal from './masters/BookMasterModal';
import PartyModal from './masters/PartyModal';
import OutstandingReportModal from './reports/OutstandingReportModal';
import SystemUtilitiesModal from './utilities/SystemUtilitiesModal';
import TrialBalanceModal from './accounting/TrialBalanceModal';
import FinalReportsModal from './reports/FinalReportsModal';
import FasCheckReportsModal from './reports/FasCheckReportsModal';
import CompanySwitchModal from './company/CompanySwitchModal';
import CompanyMasterModal from './company/CompanyMasterModal';
import StockLedgerModal from './reports/StockLedgerModal';
import DataImportModal from '../components/import/DataImportModal';
import DownloadDesktopModal from '../components/desktop/DownloadDesktopModal';
import { downloadMasterTemplate } from '../utils/excelTemplateGenerator';
import { logoutWithSync } from '../utils/safeLogout';

// Rare / heavy screens — lazy OK
const JsmReport = lazy(() => import('../jsm/JsmReport'));
const PurchaseEngineModal = lazy(() => import('./purchase/PurchaseEngineModal'));
const InventoryEngineModal = lazy(() => import('./inventory/InventoryEngineModal'));
const ProductionEngineModal = lazy(() => import('./jobwork/ProductionEngineModal'));
const SalesEngineModal = lazy(() => import('./sales/SalesEngineModal'));
const AutomationEngineModal = lazy(() => import('./admin/AutomationEngineModal'));
const Stage2OpsModal = lazy(() => import('./admin/Stage2OpsModal'));
const EnterprisePlatformModal = lazy(() => import('./enterprise/EnterprisePlatformModal'));
const InfrastructureModal = lazy(() => import('./infrastructure/InfrastructureModal'));
const CommercialReleaseModal = lazy(() => import('./commercial/CommercialReleaseModal'));
const EnterpriseTestingDashboard = lazy(() => import('./commercial/EnterpriseTestingDashboard'));
const OnboardingWizard = lazy(() => import('./commercial/OnboardingWizard'));
const SalesOutstanding = lazy(() => import('./reports/SalesOutstanding'));
const GstComplianceReportsModal = lazy(() => import('./reports/GstComplianceReportsModal'));
const LotNoEntryModal = lazy(() => import('./inventory/LotNoEntryModal'));
const IssueMultipleModal = lazy(() => import('./jobwork/IssueMultipleModal'));
const CuttingBeamEntryModal = lazy(() => import('./inventory/CuttingBeamEntryModal'));
const JobWorkerMaster = lazy(() => import('./masters/JobWorkerMaster'));
const InventoryPage = lazy(() => import('./inventory/InventoryPage'));
const Gst3bMonthlyModal = lazy(() => import('./gst/Gstr3bJsmReport'));

/** The entries of one menu level (a section's dropdown or one side flyout), in screen order. */
const menuListItems = (container) => (container
  ? [...container.querySelectorAll(':scope > button.erp-menu-item, :scope > .erp-menu-item-row > button.erp-menu-item')]
    .filter((b) => !b.disabled && b.offsetParent !== null)
  : []);
const focusMenuList = (container, last = false) => {
  const list = menuListItems(container);
  (last ? list[list.length - 1] : list[0])?.focus();
};
const JsmGstr1Screen = lazy(() => import('../jsm/JsmGstr1Screen'));
const JsmLedgerOsDiffScreen = lazy(() => import('../jsm/JsmLedgerOsDiffScreen'));
const JsmTdsAddressScreen = lazy(() => import('../jsm/JsmTdsAddressScreen'));
const JsmImportBankScreen = lazy(() => import('../jsm/JsmImportBankScreen'));
const JsmEwayBulkScreen = lazy(() => import('../jsm/JsmEwayBulkScreen'));
const JsmGstr2Screen = lazy(() => import('../jsm/JsmGstr2Screen'));
const JsmLetterPadScreen = lazy(() => import('../jsm/JsmLetterPadScreen'));
const GstinJsmReport = lazy(() => import('./gst/GstinJsmReport'));
const Gstr1Modal = lazy(() => import('./gst/Gstr1JsmReport'));
const Gst2bMatchingModal = lazy(() => import('./gst/GstModals').then((m) => ({ default: m.Gst2bMatchingModal })));
const Gst3bDetailModal = lazy(() => import('./gst/AllInwardOutward3bModal'));
const Gstr1ErrorChekModal = lazy(() => import('./gst/GstModals').then((m) => ({ default: m.Gstr1ErrorChekModal })));
const GstComplianceModal = lazy(() => import('./gst/GstModals').then((m) => ({ default: m.GstComplianceModal })));
const GstReportsHub = lazy(() => import('./gst/GstReportsHub'));
const CADashboardModal = lazy(() => import('./gst/CADashboardModal'));
const GstinReportsPage = lazy(() => import('./gst/GstinReportsPage'));
const Gstr2ReportModal = lazy(() => import('./gst/Gstr2ReportModal'));
const Gstr9ReportModal = lazy(() => import('./gst/Gstr9ReportModal'));
const EWayBillHub = lazy(() => import('./gst/EWayBillHub'));
const VisitLogModal = lazy(() => import('./crm/VisitLogModal'));

const MODULE_PARENT_MAP = {
  sales: 'sales',
  purchase: 'purchase',
  receipt: 'accounting',
  payment: 'accounting',
  cashPayment: 'accounting',
  cashReceipt: 'accounting',
  cashBook: 'accounting',
  bankBook: 'accounting',
  millIssue: 'jobWork',
  millRec: 'jobWork',
  jobIssue: 'jobWork',
  jobRec: 'jobWork',
  updateJob: 'jobWork',
  accountMaster: 'masters',
  itemMaster: 'masters',
  bookMaster: 'masters',
  gstr1: 'gst',
  gst2bMatching: 'gst',
  gstCompliance: 'gst',
  caDashboard: 'gst',
  gstinReports: 'gst',
  gstr2: 'gst',
  gstr9: 'gst',
  ewayBill: 'gst',
  visit: 'sales',
  outstanding: 'reports',
  inventoryPage: 'inventory'
};

const MODULE_SUBMENU_MAP = {
  sales: 'Sales Billing',
  purchase: 'Purchase Bill',
  receipt: 'Bank Receipt',
  payment: 'Bank Payment',
  cashPayment: 'Cash Payment',
  cashReceipt: 'Cash Receipt',
  cashBook: 'Cash Book',
  bankBook: 'Bank Book',
  millIssue: 'Mill Issue',
  millRec: 'Mill Receive',
  jobIssue: 'Job Issue',
  jobRec: 'Job Receive',
  updateJob: 'Update Job',
  gstr1: 'GSTR-1',
  gst2bMatching: 'GSTR-2B Matching',
  gstCompliance: 'GST Compliance',
  caDashboard: 'CA Desk',
  gstinReports: 'GSTIN Reports',
  gstr2: 'GSTR-2 Purchase',
  gstr9: 'GSTR-9 Annual Return',
  ewayBill: 'E-Way Bill Hub',
  visit: 'Visit Log',
  outstanding: 'Outstanding Report',
  inventoryPage: 'Stock Ledger',
  accountMaster: 'Account Master',
  itemMaster: 'Item Master',
  bookMaster: 'Book Master'
};

const idOf = (value) => {
   if (value == null || value === '') return '';
   if (typeof value === 'object') return String(value._id || value.id || '');
   return String(value);
};

const ledgerRefId = (row) => idOf(row?.refId);

// The clicked row's own id wins; the bill / voucher number is only a fallback when the id is not
// found (numbers repeat across books and between receipts and payments).
const findByIdThenNo = (list, refId, matchNo) => {
   const arr = list || [];
   return (refId && arr.find((x) => idOf(x._id || x.id) === refId)) || arr.find(matchNo) || null;
};

async function resolveSaleDoc(sales, refId, docNo) {
   const cleanDoc = String(docNo || '').trim();
   const found = findByIdThenNo(sales, refId, (s) => cleanDoc && (s.invoiceNo === cleanDoc || s.billNo === cleanDoc));
   if (Array.isArray(found?.items) && found.items.length) return found;
   const id = idOf(found?._id || found?.id) || refId || cleanDoc;
   if (!id) return null;
   try {
      const full = await salesApi.get(id);
      return Array.isArray(full?.items) ? full : (found || null);
   } catch {
      return Array.isArray(found?.items) ? found : null;
   }
}

async function resolvePurchaseDoc(purchases, refId, docNo) {
   const cleanDoc = String(docNo || '').trim();
   const found = findByIdThenNo(purchases, refId, (p) => cleanDoc && (p.invoiceNo === cleanDoc || p.billNo === cleanDoc || p.supplierInvoiceNo === cleanDoc));
   if (Array.isArray(found?.items) && found.items.length) return found;
   const id = idOf(found?._id || found?.id) || refId || cleanDoc;
   if (!id) return null;
   try {
      const full = await purchasesApi.get(id);
      return Array.isArray(full?.items) ? full : (found || null);
   } catch {
      return Array.isArray(found?.items) ? found : null;
   }
}

function pickNote(list, refId, docNo, hint) {
   const rows = (list || []).filter((n) => {
      if (String(n.status || '').toLowerCase() === 'reversed') return false;
      if (refId && idOf(n.sourceVoucherId) === refId) return true;
      if (refId && idOf(n._id || n.id) === refId) return true;
      if (docNo && (n.noteNo === docNo || n.voucherNo === docNo)) return true;
      return false;
   });
   if (!rows.length) return null;
   const text = String(hint || '');
   return rows.find((n) => text && (text.includes(n.billNo || '') || text.includes(n.noteNo || ''))) || rows[0];
}

async function resolveNoteDoc(notes, refId, docNo, hint) {
   const local = pickNote(notes, refId, docNo, hint);
   if (local) return local;
   try {
      const list = await notesApi.list();
      return pickNote(list, refId, docNo, hint);
   } catch {
      return null;
   }
}

function AnimatedCounter({ value, isCurrency = true, duration = 750 }) {
   const [displayVal, setDisplayVal] = useState(0);
   const numTarget = typeof value === 'number' ? value : (parseFloat(value) || 0);

   useEffect(() => {
      if (numTarget === 0) {
         setDisplayVal(0);
         return;
      }
      let startTimestamp = null;
      let animFrameId;

      const step = (timestamp) => {
         if (!startTimestamp) startTimestamp = timestamp;
         const elapsed = timestamp - startTimestamp;
         const progress = Math.min(elapsed / duration, 1);
         const ease = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
         const current = Math.round(numTarget * ease);
         setDisplayVal(current);

         if (progress < 1) {
            animFrameId = requestAnimationFrame(step);
         } else {
            setDisplayVal(numTarget);
         }
      };

      animFrameId = requestAnimationFrame(step);
      return () => {
         if (animFrameId) cancelAnimationFrame(animFrameId);
      };
   }, [numTarget, duration]);

   if (value === null || value === undefined) {
      return <span>—</span>;
   }

   const formatted = Number(displayVal).toLocaleString('en-IN');
   return <span>{isCurrency ? `₹ ${formatted}` : formatted}</span>;
}

const Dashboard = () => {
   const navigate = useNavigate();
   const { user, logout, bootstrapMasters, refreshAllData, sales, purchases, inventoryLots, jobWorkEntries, parties, items, plan, fetchDashboardSummary, dashboardSummary, dashboardLoading, vouchers, notes, books: storeBooks, ledgers, fetchBooks } = useStore();
   const globalMasters = useGlobalMasters();
   const companySettings = useConfigStore((s) => s.companySettings);
   const companyMeta = useConfigStore((s) => s.company);
   const [mobileNarrow, setMobileNarrow] = useState(() =>
      typeof window !== 'undefined' && window.matchMedia('(max-width: 820px)').matches
   );
   useEffect(() => {
      const mq = window.matchMedia('(max-width: 820px)');
      const onChange = () => setMobileNarrow(mq.matches);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
   }, []);
   const mobileViewOnly = mobileNarrow && plan?.mobileView === true;

   const setupGaps = useMemo(() => {
      const st = companySettings || {};
      const meta = companyMeta?.meta || {};
      const gaps = [];
      const name = String(st.legalName || st.shortName || companyMeta?.name || '').trim();
      if (!name || /^company$/i.test(name) || /^my company$/i.test(name)) gaps.push('Company legal name');
      const gstin = String(st.gstin || meta.gstin || '').replace(/\s/g, '').toUpperCase();
      if (!gstin || gstin.length < 15) gaps.push('GSTIN');
      if (!String(st.address || meta.address || '').trim()) gaps.push('Address');
      const stateCode =
         String(st.stateCode || meta.stateCode || '').trim() ||
         (gstin.length >= 2 && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : '');
      if (!stateCode) gaps.push('State code');
      if (!String(st.bankName || st.accountNo || '').trim()) gaps.push('Bank details');
      return gaps;
   }, [companySettings, companyMeta]);
   const { bundle, moduleConfig: liveModuleConfig, lastSynced } = useConfig();
   const { hasModule } = useEntitlements();
   const openCommandPalette = useUiStore((s) => s.openCommandPalette);
   const openNotificationCenter = useUiStore((s) => s.openNotificationCenter);
   const notificationUnread = useUiStore((s) => s.notificationUnread);
   const moduleConfig = liveModuleConfig || user?.moduleConfig;
   const showRecordsHub = isFlagEnabled(bundle, 'records_hub', true);
   const showCADesk = isFlagEnabled(bundle, 'ca_desk', true);
   const permissions = useMemo(() => getPermissions(user?.companyRole, user?.role), [user?.companyRole, user?.role]);
   const isCaUser = user?.companyRole === 'ca';
   const [caPwd, setCaPwd] = useState({ current: '', next: '' });
   const [caPwdSaving, setCaPwdSaving] = useState(false);

   // Uploads this computer's offline entries first, so the account opened on another PC has them.
   const handleLogout = async () => {
      if (await logoutWithSync()) navigate('/login');
   };

   /** Menu visible only when Plan sells it AND Module Control leaves it on. */
   const isParentModuleEnabled = (parentKey) => {
      if (!parentKey) return true;
      if (user?.role === 'super_admin') return true;
      // Entitlements = plan.features.modules ∩ company moduleConfig (backend truth)
      if (!hasModule(parentKey)) return false;
      if (moduleConfig?.modules?.[parentKey] === false) return false;
      if (bundle?.modules?.[parentKey] === false) return false;
      return true;
   };

   const isSubMenuItemEnabled = (parentKey, subLabel) => {
      if (!parentKey || !subLabel) return true;
      if (user?.role === 'super_admin') return true;
      const fromConfig = moduleConfig?.subMenus?.[parentKey];
      if (fromConfig && fromConfig[subLabel] === false) return false;
      const fromBundle = bundle?.subMenus?.[parentKey];
      if (fromBundle && fromBundle[subLabel] === false) return false;
      return true;
   };

   const isModuleAllowed = (moduleKey) => {
      if (user?.role === 'super_admin') return true;
      const parentModule = MODULE_PARENT_MAP[moduleKey];
      if (!parentModule) return true;
      if (!isParentModuleEnabled(parentModule)) return false;
      const subMenuLabel = MODULE_SUBMENU_MAP[moduleKey];
      return isSubMenuItemEnabled(parentModule, subMenuLabel);
   };

   const isMenuItemAllowed = (item) => {
      if (user?.role === 'super_admin') return true;
      const rawLabel = String(item?.label || '');
      if (rawLabel.startsWith('Change Company') || rawLabel.startsWith('Change Year') || rawLabel === 'Company Master' || rawLabel === 'Information') {
         return true;
      }
      // Nested folders stay visible unless the module their name belongs to is switched off
      // (e.g. "Sales Order" with Sales off); leaf gating happens inside runner / plan modules.
      const isFolder = Array.isArray(item?.children) && item.children.length > 0;

      const label = item.label;
      const key = item.key;

      if (key) return isModuleAllowed(key);

      let parentModule = null;
      let subMenuLabel = label;

      if (label.includes('Sales') || label === 'Visit Log') {
         parentModule = 'sales';
      } else if (label.includes('Purchase') || label === 'Job Purchase') {
         parentModule = 'purchase';
      } else if (label.includes('Job') || label.includes('Mill') || label.includes('Cutting') || label.includes('Beam') || label.includes('Looms') || label.includes('Production')) {
         parentModule = 'jobWork';
         if (label === 'Cutting Entry') subMenuLabel = 'Mill Issue';
         if (label === 'Beam Entry') subMenuLabel = 'Mill Receive';
      } else if (label.includes('Gst') || label.includes('GST') || label.startsWith('GSTR-') || label.startsWith('GST ')) {
         parentModule = 'gst';
      } else if (label.includes('Ledger') || label.includes('Account') || label.includes('Cash') || label.includes('Bank') || label.includes('Voucher') || label.includes('Journal') || label.includes('Debit/Credit Note') || label.includes('Tds') || label.includes('Tcs') || label.includes('Opening Balance') || label.includes('Fas Reports') || label.includes('Final Reports') || label.includes('Receipt') || label.includes('Payment') || label === 'Opening StockEntry') {
         const mastersList = ['Account', 'Account Main Group', 'Account Head', 'Book Master', 'Book Type', 'Item', 'Item Group', 'Unit', 'Item TaxSlab', 'Station', 'Transport', 'Type', 'OtherMaster', 'Lastyear BillEntry', 'Merge Event', 'Item Rate Master', 'Opening StockEntry'];
         if (mastersList.includes(label)) {
            parentModule = 'masters';
            if (label === 'Account') subMenuLabel = 'Account Master';
            if (label === 'Item') subMenuLabel = 'Item Master';
            if (label === 'Station') subMenuLabel = 'Station/City';
            if (label === 'Account Main Group') subMenuLabel = 'Account Group';
            if (label === 'Opening StockEntry') subMenuLabel = 'Opening Stock';
         } else {
            parentModule = 'accounting';
            if (label === 'Opening Balance') subMenuLabel = 'Opening Balance';
            if (label === 'Journal (GST)') subMenuLabel = 'Journal (GST)';
            if (label === 'Tds Entry') subMenuLabel = 'TDS Entry';
         }
      } else if (label.includes('Item') || label.includes('Stock') || label.includes('Unit') || label === 'Process' || label === 'Work Process') {
         parentModule = 'inventory';
         if (label === 'Inv Stock Ledger') subMenuLabel = 'Stock Ledger';
      } else if (label.includes('Outstanding') || label.includes('Report') || label.includes('Statement') || label.includes('List') || label.includes('Transaction') || label === 'Letter Pad') {
         parentModule = 'reports';
         if (label === 'Outstanding Zoom') subMenuLabel = 'Outstanding Report';
         if (label === 'Outstanding') subMenuLabel = 'Outstanding Report';
         if (label === 'Brokreg Statment') subMenuLabel = 'Broker Statement';
      } else if (label === 'Backup' || label === 'Restore' || label.includes('Year') || label.includes('Transfer') || label.includes('Voucher Relndex') || label.includes('Series') || label.includes('Expense') || label.includes('Update Main') || label.includes('Scanner') || label === 'Email Option' || label.includes('Views') || label === 'Application Sync' || label === 'Bulk Whatsapp') {
         parentModule = 'utilities';
         if (label === 'Closing / UnClosing Year') subMenuLabel = 'Year Closing';
         if (label === 'New A/c. Year ( Auto )' || label === 'New A/c. Year ( Manual )') subMenuLabel = 'New A/c Year';
         if (label === 'Bulk Whatsapp') subMenuLabel = 'Bulk WhatsApp';
      }

      if (parentModule) {
         if (!isParentModuleEnabled(parentModule)) return false;
         if (isFolder) return true;
         return isSubMenuItemEnabled(parentModule, subMenuLabel);
      }

      return true;
   };
   const [millIssueInitialData, setMillIssueInitialData] = useState(null);
   const [jobIssueInitialData, setJobIssueInitialData] = useState(null);
   const [purchaseInitialData, setPurchaseInitialData] = useState(null);
   const [salesInitialData, setSalesInitialData] = useState(null);
   const [voucherInitialId, setVoucherInitialId] = useState(null);
   const [jobInitialId, setJobInitialId] = useState(null); // mill / job receipt opened from a ledger row
   const [finalReportKind, setFinalReportKind] = useState('groupList');
   const [fasCheckKind, setFasCheckKind] = useState('interest');
   const [stockLedgerKind, setStockLedgerKind] = useState('stockMts');
   const [noteInitialId, setNoteInitialId] = useState(null);
   const [outstandingSeed, setOutstandingSeed] = useState(null);
   const [productionEngineTab, setProductionEngineTab] = useState('Board');
   const [modals, setModals] = useState({
      sales: false,
      purchase: false,
      receipt: false,
      payment: false,
      cashPayment: false,
      cashReceipt: false,
      cashBook: false,
      bankBook: false,
      millIssue: false,
      millRec: false,
      jobIssue: false,
      jobRec: false,
      updateJob: false,
      outstanding: false,
      partyOsReport: false,
      ledger: false,
      accountMaster: false,
      accountGroupMaster: false,
      itemMaster: false,
      gst3bMonthly: false,
      gstinJsm: false,
      gstr1: false,
      gst2bMatching: false,
      gst3bDetail: false,
      gstr1Errorchek: false,
      gstCompliance: false,
      caDashboard: false,
      visit: false,
      party: false,
      jobWorker: false,
      bookMaster: false,
      inventoryPage: false,
      placeholder: false,
      // New database-connected modals
      genericMaster: false,
      genericMasterType: '',
      warehouseMaster: false,
      mergeMaster: false,
      purchaseEngine: false,
      outstandingSalesFull: false,
      outstandingPurchaseFull: false,
      outstandingProcessFull: false,
      outstandingJobworkFull: false,
      contraVoucher: false,
      tdsEntry: false,
      gstComplianceReports: false,
      gstinReports: false,
      gstinReportsSection: 'sales',
      gstr2: false,
      gstr9: false,
      ewayBill: false,
      systemUtilities: false,
      zTrial: false,
      finalReport: false,
      fasCheck: false,
      companySwitch: false,
      stockLedger: false,
      issueMultiple: false,
      lotNoEntry: false,
      cuttingEntry: false,
      beamEntry: false,
      inventoryEngine: false,
      productionEngine: false,
      salesEngine: false,
      automationEngine: false,
      stage2Ops: false,
      enterprisePlatform: false,
      infrastructure: false,
      commercialRelease: false,
      enterpriseTesting: false,
      onboardingWizard: false,
      order: false,
      orderType: 'Sales',
      returnInv: false,
      returnType: 'Sales',
      note: false,
      noteType: 'Credit',
      journal: false,
      companySettings: false,
      settingsTab: 'appearance',
      settingsBillType: 'sales',
      openingBalance: false,
      openingStock: false,
      dataImport: false,
      dataImportEntity: 'auto',
      downloadDesktop: false,
      recordsHub: false,
      recordsTab: 'accounts',
      reportsHub: false,
      reportsTab: 'summary',
      reportsLeafId: null,
   });

   const [placeholderName, setPlaceholderName] = useState('');
   const [syncModalOpen, setSyncModalOpen] = useState(false);
   const [bookSelection, setBookSelection] = useState({
      isOpen: false,
      module: null,
      bookModule: null,
   });
   const [selectedBooks, setSelectedBooks] = useState({});
   const [activeMenuKey, setActiveMenuKey] = useState(null);
   const [openMenuSection, setOpenMenuSection] = useState(null);
   const [openFlyoutPath, setOpenFlyoutPath] = useState(null);
   const [isRefreshing, setIsRefreshing] = useState(false);
   const menuBarRef = useRef(null);

   // Floating Company Setup Alert: slides open on load for 2.5s, then retracts into the round bubble
   const [setupAlertOpen, setSetupAlertOpen] = useState(false);
   const setupTimerRef = useRef(null);

   useEffect(() => {
      if (setupGaps.length > 0) {
         setSetupAlertOpen(true);
         if (setupTimerRef.current) clearTimeout(setupTimerRef.current);
         setupTimerRef.current = setTimeout(() => {
            setSetupAlertOpen(false);
         }, 2500);
      } else {
         setSetupAlertOpen(false);
      }
      return () => {
         if (setupTimerRef.current) clearTimeout(setupTimerRef.current);
      };
   }, [setupGaps.length]);

   // Soft refresh: keep existing KPIs visible; only full skeleton on first empty load.
   const hasDashboardData = Boolean(dashboardSummary);
   const showDashboardSkeleton = dashboardLoading && !hasDashboardData;
   const showSoftSync = isRefreshing || (dashboardLoading && hasDashboardData);

   const openSettings = (tab = 'appearance', billType = 'sales') => {
      const resolved = tab === 'fields' ? (billType || 'sales') : tab;
      setModals((prev) => ({
         ...prev,
         companySettings: true,
         settingsTab: resolved,
         settingsBillType: billType,
      }));
   };

   const handleSync = async () => {
      setIsRefreshing(true);
      try {
         await Promise.all([refreshAllData(), fetchDashboardSummary()]);
      } finally {
         setIsRefreshing(false);
      }
   };

   useEffect(() => {
      const onDocMouseDown = (e) => {
         if (menuBarRef.current && !menuBarRef.current.contains(e.target)) {
            setOpenMenuSection(null);
            setOpenFlyoutPath(null);
         }
      };
      document.addEventListener('mousedown', onDocMouseDown);
      return () => document.removeEventListener('mousedown', onDocMouseDown);
   }, []);

   useEffect(() => {
      const onOpen = (e) => {
         const modal = e.detail?.modal;
         if (!modal) return;
         if (modal === 'reportsHub') {
            openReportsHub('summary');
            return;
         }
         if (modal === 'companySettings') {
            openSettings(e.detail?.tab || 'appearance', e.detail?.billType || 'sales');
            return;
         }
         toggleModal(modal, true);
      };
      window.addEventListener('erp:open-modal', onOpen);
      return () => window.removeEventListener('erp:open-modal', onOpen);
   }, []);

   useEffect(() => {
      if (user?.companyId || user?.role === 'super_admin') {
         fetchDashboardSummary();
         if (typeof fetchBooks === 'function') fetchBooks();
      }
   }, [user?.companyId, user?.role, fetchDashboardSummary, fetchBooks]);

   // A bill, voucher or challan saved anywhere changes these lists; recount the cards a moment later
   // (one recount for a burst of changes) instead of only on login and the Sync button.
   const firstListsRender = useRef(true);
   useEffect(() => {
      if (firstListsRender.current) { firstListsRender.current = false; return undefined; }
      if (!user?.companyId && user?.role !== 'super_admin') return undefined;
      const t = setTimeout(() => { fetchDashboardSummary(); }, 800);
      return () => clearTimeout(t);
   }, [sales, purchases, vouchers, notes, jobWorkEntries, user?.companyId, user?.role, fetchDashboardSummary]);

   useEffect(() => {
      if (!user?.companyId || user?.role === 'super_admin') return;
      const dismissed = sessionStorage.getItem('erp_onboarding_dismissed');
      if (dismissed) return;
      stage8Api
         .onboarding()
         .then((s) => {
            if (s?.status === 'pending' || ((s?.progressPct || 0) < 100 && s?.status !== 'skipped' && s?.status !== 'completed')) {
               setModals((prev) => ({ ...prev, onboardingWizard: true }));
            }
         })
         .catch(() => {});
   }, [user?.companyId, user?.role]);

   const parseMenuLabel = (label) => {
      const match = label.match(/^(\d+)\s+(.+)$/);
      if (match) return { badge: match[1], text: match[2] };
      return { badge: null, text: label };
   };
   const CORE_MODULES_WITH_BOOKS = ['sales', 'purchase', 'receipt', 'payment', 'cashPayment', 'cashReceipt', 'cashBook', 'bankBook', 'millIssue', 'millRec', 'jobIssue', 'jobRec'];

   const BOOK_MODULE_ALIAS = {
      cashBook: 'receipt',
      bankBook: 'receipt',
      cashPayment: 'payment',
      cashReceipt: 'receipt',
   };

   const getAvailableBooksForModule = useCallback((key) => {
      const bookMod = BOOK_MODULE_ALIAS[key] || key;
      let list = getBooksForModule(bookMod, storeBooks, ledgers, globalBooksFor(globalMasters, bookMod));

      // For cash/bank books, also include bank & cash ledgers if not already present as books
      const isCashOrBank = ['receipt', 'payment', 'cashBook', 'bankBook', 'cashPayment', 'cashReceipt'].includes(bookMod);
      if (isCashOrBank && Array.isArray(ledgers) && ledgers.length > 0) {
         const existingNames = new Set(list.map((b) => (b.name || '').trim().toLowerCase()));
         const bankLedgerBooks = ledgers
            .filter((l) => ['Bank', 'Cash'].includes(l.accountType) && l.isActive !== false)
            .filter((l) => !existingNames.has((l.name || '').trim().toLowerCase()))
            .map((l, i) => ({
               _id: `ledger_book_${l._id || l.id}`,
               name: l.name,
               code: l.code || String(100 + i + 1),
               module: bookMod,
               ledgerId: l._id || l.id,
               accountType: l.accountType,
            }));
         list = [...list, ...bankLedgerBooks];
      }

      if (['cashBook', 'cashPayment', 'cashReceipt'].includes(key)) {
         const filtered = list.filter((b) => {
            const n = (b.name || '').toLowerCase();
            return n.includes('cash') || b.accountType === 'Cash';
         });
         if (filtered.length > 0) list = filtered;
      } else if (['bankBook'].includes(key)) {
         const filtered = list.filter((b) => {
            const n = (b.name || '').toLowerCase();
            return n.includes('bank') || b.accountType === 'Bank';
         });
         if (filtered.length > 0) list = filtered;
      }

      return list;
   }, [storeBooks, ledgers, globalMasters]);

   // opts.askBook: the user opened the screen (toolbar / menu / hotkey) — ask for the book every time, as
   // JSM does. Opening a particular bill from a ledger / report keeps the book already chosen.
   const toggleModal = (key, val, opts = {}) => {
      // Toolbar, number keys and the rail open screens directly: the administrator's module switch applies there too.
      if (val === true && key && !isModuleAllowed(key)) {
         toast.info('This screen is switched off for your company. Contact your administrator.');
         return;
      }
      if (val === true && CORE_MODULES_WITH_BOOKS.includes(key)) {
         const available = getAvailableBooksForModule(key);

         // 1. Single Book: If only 1 book exists for this module, auto-select and open form directly!
         if (available.length <= 1) {
            const singleBook = available[0] || { name: key.toUpperCase(), code: '101', module: key };
            setSelectedBooks(prev => ({ ...prev, [key]: singleBook }));
            yieldOtherWindows(key);
            setModals(prev => ({ ...prev, [key]: true }));
            return;
         }

         // 2. Already open: bring that window forward instead of asking again. Otherwise ask every
         //    time, as JSM does (it used to remember the first choice for the whole session).
         if (modals[key]) {
            yieldOtherWindows(key);
            setModals(prev => ({ ...prev, [key]: true }));
            return;
         }
         if (!opts.askBook && selectedBooks[key]) {
            yieldOtherWindows(key);
            setModals(prev => ({ ...prev, [key]: true }));
            return;
         }

         // 3. Multiple books (> 1) and none selected yet: ask user to pick
         setBookSelection({
            isOpen: true,
            module: key,
            bookModule: BOOK_MODULE_ALIAS[key] || key,
         });
         return;
      }

      // Handle navigation or placeholder for missing modules
      if (val === true && !key) {
         setPlaceholderName('MODULE');
         setModals(prev => ({ ...prev, placeholder: true }));
         return;
      }

      // Opening any other screen — park maximized bills into the dock
      if (val === true) {
         yieldOtherWindows(key);
      }
      setModals(prev => ({ ...prev, [key]: val }));
   };

   const promptChangeBook = (key) => {
      setBookSelection({
         isOpen: true,
         module: key,
         bookModule: BOOK_MODULE_ALIAS[key] || key,
      });
   };

   const openPlaceholder = (name) => {
      setPlaceholderName(name);
      setModals(prev => ({ ...prev, placeholder: true }));
   };

   const handleSelectBook = (book) => {
      const key = bookSelection.module;
      setSelectedBooks(prev => ({ ...prev, [key]: book }));
      setBookSelection({ isOpen: false, module: null, bookModule: null });
      // Keep other bills open — minimize maximized ones so the new window can show
      yieldOtherWindows(key);
      setModals(prev => ({ ...prev, [key]: true }));
   };

   const openGenericMaster = (type) => {
      setModals(prev => ({
         ...prev,
         genericMaster: true,
         genericMasterType: type
      }));
   };

   const openOrder = (type) => {
      setModals(prev => ({
         ...prev,
         order: true,
         orderType: type
      }));
   };

   const openReturn = (type) => {
      setModals(prev => ({
         ...prev,
         returnInv: true,
         returnType: type
      }));
   };

   /** side = Purchase | Sales, type = Debit | Credit — the two axes of a note. */
   const openNote = (type, side = 'Sales') => {
      setModals(prev => ({
         ...prev,
         note: true,
         noteType: type,
         noteSide: side
      }));
   };

   const openJournal = () => {
      setModals(prev => ({
         ...prev,
         journal: true
      }));
   };

   const openRecordsHub = (tab = 'accounts') => {
      setModals(prev => ({
         ...prev,
         recordsHub: true,
         recordsTab: tab
      }));
   };

   const openReportsHub = (tab = 'summary', leafId = null) => {
      setModals(prev => ({
         ...prev,
         reportsHub: true,
         reportsTab: tab,
         reportsLeafId: leafId,
      }));
   };

   const [jsmReportForm, setJsmReportForm] = useState(null);
   const [jsmGstr1Form, setJsmGstr1Form] = useState(null);
   // JSM's desk icons open its own report windows: 2B MATCHING = "2B Matching New (Re-Concilation)",
   // R-1 ERRORCHEK = "Gstr-1 Error Checking" (not the older summary screens)
   useEffect(() => {
      const routes = { gst2bMatching: 'Rpt_Match2B_Report_Tejas', gstr1Errorchek: 'Stp_Gst_OutWrad_ErrorCheck' };
      const open = Object.keys(routes).find((k) => modals[k]);
      if (!open) return;
      setModals((prev) => ({ ...prev, [open]: false }));
      setJsmReportForm(routes[open]);
   }, [modals.gst2bMatching, modals.gstr1Errorchek]);
   const [gstinJsmKind, setGstinJsmKind] = useState('gstinPurchase');

   const openReportLeaf = (leafId) => {
      openReportsHub('summary', leafId);
   };

   /** Opens whichever screen a Reports / Others Reports entry points at. Shared by both menus. */
   const openReportExternal = (node) => {
      const ext = typeof node === 'string' ? node : node?.external;
      if (ext === 'jsmReport') setJsmReportForm(node.jsmForm);
      else if (ext === 'jsmGstr1') setJsmGstr1Form(node.jsmForm);
      else if (ext === 'gstReports' && node?.reportKind === 'gst3b') toggleModal('gst3bMonthly', true);
      else if (ext === 'gstReports' && GSTIN_JSM_FORMS[node?.reportKind]) setJsmReportForm(GSTIN_JSM_FORMS[node.reportKind]);
      else if (ext === 'gstReports') {
         setGstExcelVersion(node?.templateVersion || null);
         openGstReport(node?.reportKind || 'gstr1');
      }
      else if (ext === 'gstr1') openGstReport('gstr1');
      else if (ext === 'finalReport') {
         setFinalReportKind(node.reportKind || 'groupList');
         setModals((prev) => ({ ...prev, finalReport: true }));
      } else if (ext === 'fasCheck') {
         setFasCheckKind(node?.reportKind || 'interest');
         setModals((prev) => ({ ...prev, fasCheck: true }));
      } else if (ext === 'stockLedger') {
         setStockLedgerKind(node.reportKind || 'stockMts');
         setModals((prev) => ({ ...prev, stockLedger: true }));
      } else if (ext === 'outstanding' || ext === 'outstandingSalesFull') {
         yieldOtherWindows('outstanding');
         setModals((prev) => ({ ...prev, outstanding: true, outstandingSalesFull: true }));
      } else if (ext) toggleModal(ext, true);
   };

   const [companyPanel, setCompanyPanel] = useState('list');
   const openCompanyPanel = (panel) => {
      setCompanyPanel(panel);
      if (panel === 'master' || panel === 'new') {
         setModals((prev) => ({ ...prev, companyMaster: true }));
      } else {
         setModals((prev) => ({ ...prev, companySwitch: true }));
      }
   };
   const shellOpen = Object.values(modals).some((v) => v === true) || bookSelection.isOpen || syncModalOpen;
   useEffect(() => {
      if (isCaUser) toggleModal('caDashboard', true);
   }, [isCaUser]);
   useEffect(() => {
      const onKey = (e) => {
         if (e.repeat || e.isComposing || user?.companyRole === 'ca') return;
         const el = e.target;
         const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
         if (typing || shellOpen) return;
         const key = String(e.key || '').toLowerCase();
         const ctrl = e.ctrlKey || e.metaKey;
         if (ctrl && !e.altKey && !e.shiftKey && key === 's') {
            e.preventDefault();
            toggleModal('sales', true, { askBook: true });
            return;
         }
         if (!ctrl && !e.altKey && !e.shiftKey && (e.key === 'F2' || e.key === 'F3')) {
            e.preventDefault();
            openCompanyPanel(e.key === 'F2' ? 'year' : 'list');
            return;
         }
         // JSM toolbar keys on the desktop: 1-9, Z (Trail), F10 (Help)
         if (!ctrl && !e.altKey && !e.metaKey && document.activeElement?.closest?.('.erp-menu-bar') == null) {
            const tool = { 1: 'sales', 2: 'purchase', 3: 'receipt', 4: 'payment', 5: 'millIssue', 6: 'millRec', 7: 'jobIssue', 8: 'jobRec', 9: 'outstanding', z: 'zTrial', f10: 'help' }[key];
            if (tool && (!e.shiftKey || key === 'z')) {
               e.preventDefault();
               runToolbarItemRef.current?.({ id: tool });
               return;
            }
         }
         if (!e.altKey || ctrl || e.shiftKey) return;
         const open = {
            s: () => toggleModal('sales', true, { askBook: true }),
            p: () => toggleModal('purchase', true, { askBook: true }),
            r: () => openReportsHub('summary'),
            l: () => { setLedgerOpenSeed(null); toggleModal('ledger', true); },
            b: () => toggleModal('receipt', true, { askBook: true }),
            y: () => toggleModal('payment', true, { askBook: true }),
            m: () => toggleModal('millIssue', true, { askBook: true }),
            g: () => toggleModal('gstr1', true),
            o: () => toggleModal('outstanding', true),
         }[key];
         if (!open) return;
         e.preventDefault();
         open();
      };
      window.addEventListener('keydown', onKey, true);
      return () => window.removeEventListener('keydown', onKey, true);
   }, [shellOpen, user?.companyRole]);

   useEffect(() => {
      const isTyping = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      // The section buttons only — never the bar's Exit (logout) button.
      const triggers = () => [...document.querySelectorAll('.erp-menu-bar .erp-menu-trigger')].filter((b) => !b.hasAttribute('data-menu-exit'));
      // A plain Alt press-and-release focuses the menu bar, as in JSM (Windows menus); F10 is JSM's Help.
      let altAlone = false;
      const onAltDown = (e) => { altAlone = e.key === 'Alt' && !e.ctrlKey && !e.shiftKey && !e.metaKey; };
      const onAltUp = (e) => {
         if (e.key !== 'Alt' || !altAlone) return;
         altAlone = false;
         if (isTyping(document.activeElement) || document.querySelector('[data-erp-modal-z]')) return;
         e.preventDefault();
         triggers()[0]?.focus();
      };
      const toolbarButtons = () => [...document.querySelectorAll('.erp-jsm-toolbar button, aside.erp-rail button')];
      const onMenuKey = (e) => {
         if (e.key !== 'Alt') altAlone = false;
         if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
         const el = e.target;
         // If Book Selection modal is open, let IT handle arrow/enter/escape — don't steal keys
         if (document.querySelector('[data-book-selection-modal]')) return;
         if (e.key === 'F9') {
            e.preventDefault();
            e.stopPropagation();
            const rail = toolbarButtons();
            const current = rail.find((btn) => /--active|bg-\[var\(--accent\)\]/.test(btn.className)) || rail[0];
            current?.focus();
            return;
         }
         const onRail = el?.closest?.('.erp-jsm-toolbar button, aside.erp-rail button');
         if (onRail && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
            const rail = toolbarButtons();
            const i = rail.indexOf(onRail);
            if (i < 0) return;
            e.preventDefault();
            e.stopPropagation();
            const fwd = e.key === 'ArrowDown' || e.key === 'ArrowRight';
            const next = e.key === 'Home' ? rail[0]
               : e.key === 'End' ? rail[rail.length - 1]
               : rail[(i + (fwd ? 1 : rail.length - 1)) % rail.length];
            next?.focus();
            return;
         }
         // ── Menu bar, Windows / JSM style: Left/Right between sections, Down into the list, Up/Down in a
         // list, Right (or Enter) opens a side list and goes into it, Left (or Esc) comes back out of it.
         const onTrigger = el?.closest?.('.erp-menu-trigger');
         const item = el?.closest?.('button.erp-menu-item');
         const inMenu = item && item.closest('.erp-menu-dropdown') ? item : null;
         if (!onTrigger && !inMenu) return;
         const pathOf = (b) => b?.getAttribute('data-menu-path') || null;
         const levelOf = (b) => b.closest('.erp-menu-flyout, .erp-menu-dropdown');
         const ownerOf = (level) => (level?.classList.contains('erp-menu-flyout')
            ? level.parentElement?.querySelector(':scope > button.erp-menu-item') : null);
         const sectionTrigger = (b) => b.closest('.erp-menu-dropdown')?.parentElement?.querySelector(':scope > .erp-menu-trigger');
         const goSection = (from, dir) => {
            const list = triggers();
            const i = list.indexOf(from);
            if (i < 0) return;
            const next = list[(i + dir + list.length) % list.length];
            next?.focus();
            next?.click(); // opens it; the click puts the cursor on its first entry
         };
         const stop = () => { e.preventDefault(); e.stopPropagation(); };

         if (onTrigger) {
            if (e.key === 'Escape') { stop(); setOpenMenuSection(null); setOpenFlyoutPath(null); return; }
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { stop(); goSection(onTrigger, e.key === 'ArrowRight' ? 1 : -1); return; }
            if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowUp') {
               stop();
               if (!onTrigger.classList.contains('erp-menu-trigger--open')) onTrigger.click();
               focusMenuList(onTrigger.parentElement?.querySelector(':scope > .erp-menu-dropdown'), e.key === 'ArrowUp');
            }
            return;
         }

         const level = levelOf(inMenu);
         const owner = ownerOf(level);
         const isParent = inMenu.classList.contains('erp-menu-item--parent');
         const backOut = () => {
            // close this side list and put the cursor back on the entry that opened it
            const ownerLevel = levelOf(owner);
            setOpenFlyoutPath(pathOf(ownerOf(ownerLevel)));
            owner.focus();
         };
         const goIn = () => {
            // rendered at once, so a fast next key press already lands inside the side list
            flushSync(() => setOpenFlyoutPath(pathOf(inMenu)));
            focusMenuList(inMenu.parentElement?.querySelector(':scope > .erp-menu-flyout'));
         };

         if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
            const list = menuListItems(level);
            const i = list.indexOf(inMenu);
            if (i < 0) return;
            stop();
            const next = e.key === 'Home' ? list[0]
               : e.key === 'End' ? list[list.length - 1]
               : list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length];
            // moving within a list closes any side list another entry had open
            setOpenFlyoutPath(pathOf(owner));
            next?.focus();
            return;
         }
         if (e.key === 'ArrowRight') {
            stop();
            if (isParent) goIn();
            else goSection(sectionTrigger(inMenu), 1);
            return;
         }
         if (e.key === 'ArrowLeft') {
            stop();
            if (owner) backOut();
            else goSection(sectionTrigger(inMenu), -1);
            return;
         }
         if ((e.key === 'Enter' || e.key === ' ') && isParent) {
            stop();
            goIn();
            return;
         }
         if (e.key === 'Escape') {
            stop();
            if (owner) backOut();
            else {
               const trig = sectionTrigger(inMenu);
               setOpenMenuSection(null);
               setOpenFlyoutPath(null);
               trig?.focus();
            }
         }
         // Enter on an ordinary entry: the browser presses the button, which opens the screen.
      };
      window.addEventListener('keydown', onMenuKey, true);
      window.addEventListener('keydown', onAltDown, true);
      window.addEventListener('keyup', onAltUp, true);
      return () => {
         window.removeEventListener('keydown', onMenuKey, true);
         window.removeEventListener('keydown', onAltDown, true);
         window.removeEventListener('keyup', onAltUp, true);
      };
   }, []);

   // The quick-toolbar sidebar's width, read by the bill windows (useErpWindow / erp-polish.css) so they open
   // beside it instead of over it. Cleared when the shell unmounts (login, admin pages).
   useEffect(() => {
      const root = document.documentElement;
      if (isCaUser) root.style.removeProperty('--erp-rail-w');
      else root.style.setProperty('--erp-rail-w', '96px');
      window.dispatchEvent(new Event('resize'));
      return () => root.style.removeProperty('--erp-rail-w');
   }, [isCaUser]);

   const [gstHubInitialReport, setGstHubInitialReport] = useState('gstr1');
   // The older GSTR-1 Excel entries open the same report but download that template's layout.
   const [gstExcelVersion, setGstExcelVersion] = useState(null);
   // JSM opens its own parameter screen (From/To, Party/Book lists, GroupBy) before any GSTIN book;
   // these keys go straight to that screen instead of the older in-hub grid.
   const GSTIN_JSM_FORMS = {
      gstinSales: 'A_Gstr1_SalesInvoiceSummary',
      gstinPurchase: 'A_Gstr2_PurchaseSummary#All',
      gstinProcess: 'A_Gstr2_ProcessSummary',
      gstinJobwork: 'A_Gstr2_JobWorkReceiptSummary',
      gstinJournal: 'Rpt_Journal_Details_Report',
      gstinExpense: 'A_Gstr2_Expense',
   };
   const openGstReport = (reportKey = 'gstr1') => {
      if (GSTIN_JSM_FORMS[reportKey]) {
         setModals(prev => ({ ...prev, gstReports: false }));
         setJsmReportForm(GSTIN_JSM_FORMS[reportKey]);
         return;
      }
      setGstHubInitialReport(reportKey);
      setModals(prev => ({ ...prev, gstReports: true }));
   };

   const openGstinReports = (section = 'sales') => {
      const map = {
         sales: 'gstinSales',
         purchase: 'gstinPurchase',
         process: 'gstinProcess',
         jobwork: 'gstinJobwork',
         journal: 'gstinJournal',
         expense: 'gstinExpense',
         itc04: 'itc04',
         reconciliation: 'gstrMatching',
         gstr1errors: 'gstr1Errors',
      };
      openGstReport(map[section] || 'gstinSales');
   };

   const recentActivity = useMemo(() => {
      const fmtRel = (d) => {
         if (!d) return '';
         const diff = Date.now() - new Date(d).getTime();
         const mins = Math.floor(diff / 60000);
         if (mins < 60) return `${mins || 1} mins ago`;
         const hrs = Math.floor(mins / 60);
         if (hrs < 24) return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
         return new Date(d).toLocaleDateString('en-IN');
      };
      const acts = [];
      
      sales.forEach((s) => acts.push({
        text: `Sales Invoice ${s.invoiceNo} — ₹${(s.netAmount || 0).toLocaleString('en-IN')}`,
        timeStr: fmtRel(s.date || s.createdAt),
        timestamp: new Date(s.date || s.createdAt).getTime(),
        type: 'sales'
      }));
      
      purchases.forEach((p) => acts.push({
        text: `Purchase Bill ${p.billNo || p.invoiceNo || 'N/A'} — ₹${(p.netAmount || 0).toLocaleString('en-IN')}`,
        timeStr: fmtRel(p.date || p.createdAt),
        timestamp: new Date(p.date || p.createdAt).getTime(),
        type: 'purchase'
      }));
      
      jobWorkEntries.forEach((j) => acts.push({
        text: `${j.status === 'Issued' ? 'Mill Issue' : 'Mill Receipt'} ${j.jobCardNo || j.challanNo} — ${j.status}`,
        timeStr: fmtRel(j.issueDate || j.createdAt),
        timestamp: new Date(j.issueDate || j.createdAt).getTime(),
        type: 'job'
      }));
      
      // Sort chronologically descending
      acts.sort((a, b) => b.timestamp - a.timestamp);
      
      return acts.slice(0, 6).map(act => ({
        text: act.text,
        time: act.timeStr,
        type: act.type
      }));
   }, [sales, purchases, jobWorkEntries]);

   const handleMenuItemClick = (item) => {
      const key = item.key || item.label;
      setActiveMenuKey(key);
      if (item.action) {
         item.action();
      } else if (item.key) {
         toggleModal(item.key, true, { askBook: true });
      } else {
         openPlaceholder(item.label || item);
      }
   };

   const menuData = {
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

   // A sub-menu that would run past the bottom of the window opens higher up, as in Windows.
   const keepFlyoutOnScreen = (el) => {
      if (!el) return;
      el.style.top = '';
      const over = el.getBoundingClientRect().bottom - (window.innerHeight - 30); // clear the KEYS bar
      if (over > 0) el.style.top = `${-over}px`;
   };

   const visibleMenuData = useMemo(() => {
      const filtered = {};
      Object.entries(menuData).forEach(([section, items]) => {
         if (section === 'Advanced') return;
         if (permissions.canAccessSection(section)) {
            let allowedItems = items.filter(isMenuItemAllowed);
            if (section === 'Master') {
               // Master sub-menus: the folder obeys its own right, each entry inside keeps the right it had at top level
               const allowTree = (list) => list
                  .filter((i) => (i.children ? isMenuItemAllowed({ label: i.label }) : isMenuItemAllowed(i)))
                  .map((i) => (i.children ? { ...i, children: allowTree(i.children) } : i))
                  .filter((i) => !i.children || i.children.length > 0);
               allowedItems = allowTree(allowedItems);
            }
            if (section === 'Admin') {
               allowedItems = allowedItems.filter(i => i.label !== 'User Rights' || permissions.canManageUsers);
            }
            if (!showDevTools()) {
               allowedItems = allowedItems.filter((i) => !DEV_ONLY_MENU_LABELS.has(i.label));
            }
            if (allowedItems.length > 0) {
               filtered[section] = allowedItems;
            }
         }
      });
      const companyItems = (menuData.Company || []).filter(isMenuItemAllowed);
      if (companyItems.length) filtered.Company = companyItems;
      return filtered;
   }, [permissions, moduleConfig, bundle, user?.role, showRecordsHub, hasModule]);

   // JSM's menu bar order; Records (MERN only) comes last, before Exit.
   const JSM_MENU_ORDER = ['Master', 'Transaction', 'Inventory', 'Reports', 'Others Reports', 'Utilities', 'Setup System', 'Company', 'Records'];
   const menuSections = useMemo(() => {
      const keys = Object.keys(visibleMenuData);
      const rank = (k) => { const i = JSM_MENU_ORDER.indexOf(k); return i < 0 ? JSM_MENU_ORDER.length : i; };
      return [...keys].sort((a, b) => rank(a) - rank(b));
   }, [visibleMenuData]);

   const ALL_CORE_MODULES = [
      { id: 1, label: 'Sales Billing', icon: faFileInvoiceDollar, key: 'sales' },
      { id: 2, label: 'Purchase', icon: faCartFlatbed, key: 'purchase' },
      // Sales Return & Purchase Return hidden from rail — use Transaction menu instead
      { id: 3, label: 'Bank Receipt', icon: faMoneyCheckDollar, key: 'receipt' },
      { id: 4, label: 'Bank Payment', icon: faHandHoldingDollar, key: 'payment' },
      { id: 5, label: 'Mill Issue', icon: faTruckArrowRight, key: 'millIssue' },
      { id: 6, label: 'Mill Receive', icon: faWarehouse, key: 'millRec' },
      { id: 7, label: 'Job Issue', icon: faScrewdriverWrench, key: 'jobIssue' },
      { id: 8, label: 'Job Receive', icon: faClipboardCheck, key: 'jobRec' },
      { id: 9, label: 'CA Desk', icon: faUserTie, key: 'caDashboard', flag: 'ca_desk' },
      { id: 10, label: 'GSTR-1', icon: faChartPie, key: 'gstr1' },
      { id: 16, label: 'GST Reports', icon: faChartPie, key: 'gstReports' },
      { id: 11, label: 'GSTR-2', icon: faChartPie, key: 'gst2bMatching' },
      { id: 14, label: 'Outstanding', icon: faChartPie, key: 'outstanding' },
   ];

   const coreModules = useMemo(() => {
      if (isCaUser) return ALL_CORE_MODULES.filter((mod) => mod.key === 'caDashboard');
      // For regular company users: always show all core modules in the quick-access rail.
      // Plan/permission gating is enforced inside each modal — the rail is just shortcuts.
      // (Previously only showing filtered set caused rail to show only "GST Reports" when
      //  plan/moduleConfig restricted other modules.)
      return ALL_CORE_MODULES.filter((mod) => !mod.flag || isFlagEnabled(bundle, mod.flag, true));
   }, [moduleConfig, bundle, user?.role, isCaUser]);

   const openModalDirect = (key) => {
      if (key && !isModuleAllowed(key)) {
         toast.info('This screen is switched off for your company. Contact your administrator.');
         return;
      }
      yieldOtherWindows(key);
      setModals(prev => ({ ...prev, [key]: true }));
   };

   // JSM's black quick toolbar: "1 Sales | 2 Pur | 3 Rec | 4 Pay | Ledger | Z Trail | 5 M.Iss | 6 M.Rec |
   // 7 J.Iss | 8 J.Rec || 9 Debt O/s | F10 Help". The digit / letter keys work on the desktop like in JSM.
   const JSM_TOOLBAR = [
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
   const showKeyHelp = () => toast.info('1 Sales · 2 Pur · 3 Rec · 4 Pay · Z Trail · 5 M.Iss · 6 M.Rec · 7 J.Iss · 8 J.Rec · 9 Debt O/s · Alt menu · F9 toolbar · F2 year · F3 company. Inside a bill: Enter next field, Ctrl+Enter save, Esc close.');
   const onOpenJobById = (id) => {
      const jobs = useStore.getState().jobWorkEntries || [];
      const found = jobs.find((j) => idOf(j._id || j.id) === String(id));
      if (!found) { toast.info('This record could not be opened'); return; }
      const isJobWork = String(found.processType || '') === 'Job Work';
      setJobInitialId(idOf(found._id || found.id));
      toggleModal(isJobWork ? 'jobRec' : 'millRec', true);
      setTimeout(() => focusErpWindow(isJobWork ? 'jobRec' : 'millRec'), 40);
   };
   const onOpenJsmReportRow = async (row) => {
      if (!row) return;
      const id = row.ENT_NO || row._id || row.id || '';
      const billNo = row.NCBILL_NO || row.SRAL_NO || row.INVOICE || row.billNo || row.invoiceNo || '';
      const saleDoc = await resolveSaleDoc(sales, id, billNo);
      if (saleDoc) {
         setSalesInitialData(saleDoc);
         openModalDirect('sales');
         setTimeout(() => focusErpWindow('sales'), 40);
         return;
      }
      const purDoc = await resolvePurchaseDoc(purchases, id, billNo);
      if (purDoc) {
         setPurchaseInitialData(purDoc);
         openModalDirect('purchase');
         setTimeout(() => focusErpWindow('purchase'), 40);
         return;
      }
      const jobs = useStore.getState().jobWorkEntries || [];
      const foundJob = jobs.find((j) => (id && idOf(j._id || j.id) === id) || (billNo && (String(j.billGpNo || '') === billNo || String(j.jobCardNo || '') === billNo)));
      if (foundJob) {
         const isJobWork = String(foundJob.processType || '') === 'Job Work';
         setJobInitialId(idOf(foundJob._id || foundJob.id));
         openModalDirect(isJobWork ? 'jobRec' : 'millRec');
         setTimeout(() => focusErpWindow(isJobWork ? 'jobRec' : 'millRec'), 40);
         return;
      }
      if (id) onOpenJobById(id);
   };
   const onOpenGstr1Invoice = async (invoiceNo) => {
      try {
         const found = await resolveSaleDoc(sales, '', invoiceNo);
         if (!found) { toast.error('Bill could not be opened'); return; }
         setSalesInitialData(found);
         toggleModal('sales', true);
         setTimeout(() => focusErpWindow('sales'), 40);
      } catch {
         toast.error('Bill could not be opened');
      }
   };
   const onOpenGstinRow = async ({ id, sourceType }) => {
      try {
         if (sourceType === 'sales') {
            const found = await resolveSaleDoc(sales, id, '');
            if (!found) { toast.error('Bill could not be opened'); return; }
            setSalesInitialData(found);
            toggleModal('sales', true);
            setTimeout(() => focusErpWindow('sales'), 40);
         } else if (sourceType === 'purchase') {
            const found = await resolvePurchaseDoc(purchases, id, '');
            if (!found) { toast.error('Bill could not be opened'); return; }
            setPurchaseInitialData(found);
            toggleModal('purchase', true);
            setTimeout(() => focusErpWindow('purchase'), 40);
         } else if (sourceType === 'job') {
            onOpenJobById(id);
         }
      } catch {
         toast.error('Bill could not be opened');
      }
   };

   const [ledgerOpenSeed, setLedgerOpenSeed] = useState(null);
   const onOpenReportLedger = ({ ledgerId, name }) => {
      if (!ledgerId && !name) return;
      setLedgerOpenSeed({ ledgerId: ledgerId || null, name: name || '' });
      toggleModal('ledger', true);
      setTimeout(() => focusErpWindow('ledger'), 40);
   };

   const onOpenOutstandingBill = async ({ billId, billType, type: osType }) => {
      const isSales = billType ? billType === 'SalesInvoice' : osType === 'receivable';
      const isPurchase = billType ? billType === 'PurchaseBill' : osType === 'payable';
      try {
         if (isSales) {
            const found = await resolveSaleDoc(sales, billId, '');
            if (!found) { toast.error('Bill could not be opened'); return; }
            setSalesInitialData(found);
            toggleModal('sales', true);
            setTimeout(() => focusErpWindow('sales'), 40);
         } else if (isPurchase) {
            const found = await resolvePurchaseDoc(purchases, billId, '');
            if (!found) { toast.error('Bill could not be opened'); return; }
            setPurchaseInitialData(found);
            toggleModal('purchase', true);
            setTimeout(() => focusErpWindow('purchase'), 40);
         } else {
            toast.info('Open this bill from Mill / Job Receive records.');
         }
      } catch {
         toast.error('Bill could not be opened');
      }
   };

   const runToolbarItem = (t) => {
      setActiveMenuKey(t.id);
      if (t.id === 'outstanding' && !isModuleAllowed('outstanding')) {
         toast.info('This screen is switched off for your company. Contact your administrator.');
         return;
      }
      if (t.id === 'zTrial') setModals(prev => ({ ...prev, zTrial: true }));
      else if (t.id === 'outstanding') {
         yieldOtherWindows('outstanding');
         setModals(prev => ({ ...prev, outstanding: true, outstandingSalesFull: true }));
      } else if (t.id === 'help' || t.id === 'helpKeys') showKeyHelp();
      else if (t.id === 'update') refreshAllData().then(() => toast.success('All data refreshed.'));
      else if (t.id === 'eway') openGstReport('ewayStatus');
      else if (t.id === 'desk') toggleModal('caDashboard', true);
      else if (t.id === 'settings') openSettings('appearance');
      else toggleModal(t.id, true, { askBook: true });
   };
   const runToolbarItemRef = useRef(runToolbarItem);
   runToolbarItemRef.current = runToolbarItem;
   const formatDeskStamp = (d) => {
      const t = new Date(d);
      if (Number.isNaN(t.getTime())) return '';
      const p = (n) => String(n).padStart(2, '0');
      return `${p(t.getDate())}/${p(t.getMonth() + 1)}/${t.getFullYear()} ${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}`;
   };

   return (
      <div className="erp-shell erp-shell-with-kbd fixed inset-0 flex overflow-hidden">

         {/* CA users keep the small rail (CA Desk + password); everyone else gets the JSM quick toolbar under the menu */}
         {isCaUser && <aside className="erp-rail flex flex-col py-2 gap-0.5 shrink-0 overflow-y-auto no-scrollbar">
            <p className="px-3 py-1.5 text-[9px] font-semibold text-[var(--text-muted)] uppercase tracking-wider shrink-0" title="F9 focuses this list. Up and Down move. Enter opens.">Quick · F9</p>
            {!isCaUser && (
               <button
                  type="button"
                  onClick={() => openCompanyPanel('list')}
                  className="w-[calc(100%-0.5rem)] mx-1 flex items-center gap-2 h-8 px-2 rounded-lg text-left text-[var(--accent)] bg-[var(--accent-light)] hover:bg-[var(--accent)] hover:text-white"
                  title="Change Company, year, and licence"
               >
                  <span className="text-[11px] font-semibold truncate leading-tight">Company</span>
               </button>
            )}
            {coreModules.map((mod) => (
               <button
                  key={mod.id}
                  type="button"
                  onClick={() => {
                     setActiveMenuKey(mod.key);
                     if (mod.key === 'salesReturn') openReturn('Sales');
                     else if (mod.key === 'purchaseReturn') openReturn('Purchase');
                     else if (mod.key === 'outstanding') {
                        yieldOtherWindows('outstanding');
                        setModals(prev => ({ ...prev, outstanding: true, outstandingSalesFull: true }));
                     }
                     else toggleModal(mod.key, true);
                  }}
                  className={`mx-1.5 flex items-center gap-2 h-8 px-2 rounded-lg text-left transition-colors cursor-pointer ${
                     activeMenuKey === mod.key
                        ? 'bg-[var(--accent)] text-white shadow-sm'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--accent-light)] hover:text-[var(--accent)]'
                  }`}
               >
                  <FontAwesomeIcon icon={mod.icon} className="text-[11px] w-3.5 shrink-0" />
                  <span className="text-[11px] font-medium truncate leading-tight">{mod.label}</span>
               </button>
            ))}
            <div className="mt-auto pt-2 border-t border-[var(--border)] mx-1.5">
               {!isCaUser && <button
                  type="button"
                  onClick={() => { setActiveMenuKey('ledger'); setLedgerOpenSeed(null); toggleModal('ledger', true); }}
                  className={`w-full flex items-center gap-2 h-8 px-2 rounded-lg text-left transition-colors cursor-pointer ${
                     activeMenuKey === 'ledger'
                        ? 'bg-[var(--accent)] text-white shadow-sm'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--accent-light)] hover:text-[var(--accent)]'
                  }`}
               >
                  <FontAwesomeIcon icon={faBook} className="text-[11px] w-3.5 shrink-0" />
                  <span className="text-[11px] font-medium truncate leading-tight">Ledger</span>
               </button>}
               {isCaUser && <button
                  type="button"
                  onClick={() => setCaPwd((p) => ({ ...p, open: !p.open }))}
                  className="w-full flex items-center gap-2 h-8 px-2 rounded-lg text-left transition-colors cursor-pointer text-[var(--text-secondary)] hover:bg-[var(--accent-light)] hover:text-[var(--accent)]"
               >
                  <FontAwesomeIcon icon={faGear} className="text-[11px] w-3.5 shrink-0" />
                  <span className="text-[11px] font-medium truncate leading-tight">Settings</span>
               </button>}
               {!isCaUser && <button
                  type="button"
                  onClick={() => openSettings('appearance')}
                  className="w-full flex items-center gap-2 h-8 px-2 rounded-lg text-left transition-colors cursor-pointer text-[var(--text-secondary)] hover:bg-[var(--accent-light)] hover:text-[var(--accent)]"
               >
                  <FontAwesomeIcon icon={faGear} className="text-[11px] w-3.5 shrink-0" />
                  <span className="text-[11px] font-medium truncate leading-tight">Settings</span>
               </button>}
               <button
                  type="button"
                  onClick={() => toast.info('Ctrl+S Sales · Alt+P Purchase · Alt+R Reports · Alt+L Ledger · Alt+B Receipt · Alt+Y Payment · Alt+M Mill · Alt+G GSTR-1 · Alt+O Outstanding. Bill open hone par yeh keys nahi chalti. Save ab bhi Ctrl+Enter hai.')}
                  className="w-full flex items-center gap-2 h-8 px-2 rounded-lg text-left transition-colors cursor-pointer text-[var(--text-secondary)] hover:bg-[var(--accent-light)] hover:text-[var(--accent)]"
               >
                  <FontAwesomeIcon icon={faCircleQuestion} className="text-[11px] w-3.5 shrink-0" />
                  <span className="text-[11px] font-medium truncate leading-tight">Help</span>
               </button>
            </div>
         </aside>}

         {/* JSM quick toolbar as a left sidebar (1 Sales, 2 Pur, ...). F9 focuses it; Up/Down move, Enter opens. */}
         {!isCaUser && (
            <nav className="erp-jsm-toolbar erp-jsm-toolbar--side select-none" aria-label="Quick toolbar (F9)">
               <span className="erp-jsm-toolbar__user" aria-hidden>{(user?.name || 'U').charAt(0).toUpperCase()}</span>
               {JSM_TOOLBAR.map((t) => (t.sep ? (
                  <span key={t.sep} className="erp-jsm-toolbar__sep" aria-hidden />
               ) : (
                  <button
                     key={t.id || t.label}
                     type="button"
                     data-jsm-tool={t.id}
                     title={t.hotkey ? `${t.title} (${t.hotkey})` : t.title}
                     onClick={() => runToolbarItem(t)}
                     className={`erp-jsm-toolbar__btn${t.small ? ' erp-jsm-toolbar__btn--small' : ''}${activeMenuKey === t.id ? ' erp-jsm-toolbar__btn--active' : ''}`}
                  >
                     {t.hotkey && !t.small ? `${t.hotkey} ` : ''}{t.label}
                  </button>
               )))}
            </nav>
         )}

         {/* Main area */}
         <main className="flex-1 min-w-0 flex flex-col bg-[var(--bg-base)] relative min-h-0">
            <header className="shrink-0 relative z-[4000] bg-[var(--bg-card)] border-b border-[var(--border)]">
               {mobileViewOnly && (
                  <div className="px-3 py-1 text-[11px] font-semibold text-amber-900 bg-amber-100 border-b border-amber-200">
                     Mobile view — is plan par sirf dekh sakte ho. Bill edit, save aur master change phone par band hai.
                  </div>
               )}
               <div className="flex items-center justify-between gap-2 px-3 h-8">
                  <div className="flex items-center gap-2 min-w-0">
                     <div className="w-5 h-5 rounded bg-[var(--accent)] text-white flex items-center justify-center font-semibold text-[10px] shrink-0">
                        {(user?.companyName || user?.company?.name || companySettings?.legalName || companySettings?.shortName || companyMeta?.name || 'C').charAt(0)}
                     </div>
                     <button
                        type="button"
                        onClick={() => openCompanyPanel('list')}
                        className="min-w-0 text-left"
                        title="Change Company (F3)"
                     >
                        <p className="text-[11px] font-semibold text-[var(--text-primary)] truncate leading-none">
                           {user?.companyName || user?.company?.name || companySettings?.legalName || companySettings?.shortName || companyMeta?.name || 'Company'}
                        </p>
                        <p className="text-[9px] font-semibold text-[var(--accent)] leading-none">Change company · F3</p>
                     </button>
                  </div>

                  {!isCaUser && <div className="hidden md:flex flex-1 max-w-xs mx-2">
                     <div className="relative w-full">
                        <FontAwesomeIcon icon={faSearch} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] text-[10px]" />
                        <button
                           type="button"
                           onClick={() => openCommandPalette()}
                           className="w-full h-6 bg-[var(--bg-subtle)] border border-[var(--border)] rounded-md py-0 pl-7 pr-2 text-[11px] text-left text-[var(--text-muted)] hover:border-[var(--accent)]"
                        >
                           Search… <span className="text-[9px] opacity-70">Ctrl+K</span>
                        </button>
                     </div>
                  </div>}

                  <div className="flex items-center gap-2 shrink-0">
                     {!isCaUser && <OfflineIndicator onOpenSync={() => setSyncModalOpen(true)} />}
                     {!isCaUser && <PanelSwitcher variant="light" />}
                     {!isCaUser && <button
                        type="button"
                        onClick={() => navigate('/subscription')}
                        className="h-6 px-2 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] border border-[var(--border)] rounded-md bg-white hover:bg-[var(--bg-subtle)]"
                        title="Subscription & billing"
                     >
                        Plan
                     </button>}
                     {!isCaUser && <button type="button" onClick={() => refreshAllData()} className="h-6 px-2 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)] border border-[var(--border)] rounded-md bg-white hover:bg-[var(--bg-subtle)]">
                        <FontAwesomeIcon icon={faSync} className={`text-[9px] mr-1 ${isRefreshing ? 'animate-spin' : ''}`} />Sync
                     </button>}
                     {!isCaUser && (
                        <button
                           type="button"
                           onClick={() => setModals(prev => ({ ...prev, downloadDesktop: true }))}
                           className="h-6 px-2.5 flex items-center gap-1.5 text-[10px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-md transition-all shadow-2xs"
                           title="Download Desktop Application (.exe) for Windows"
                        >
                           <FontAwesomeIcon icon={faDesktop} className="text-[10px] text-emerald-600" />
                           <span className="hidden sm:inline">Desktop App</span>
                           <span className="bg-emerald-600 text-white text-[8px] font-bold px-1 rounded-xs uppercase tracking-wider">.exe</span>
                        </button>
                     )}
                     {!isCaUser && <button
                        type="button"
                        onClick={() => openNotificationCenter()}
                        className="relative w-6 h-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        title="Notifications"
                     >
                        <FontAwesomeIcon icon={faBell} className="text-[12px]" />
                        {notificationUnread > 0 && (
                           <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-rose-600 text-white text-[8px] font-bold flex items-center justify-center">
                              {notificationUnread > 99 ? '99+' : notificationUnread}
                           </span>
                        )}
                     </button>}
                     <div className="flex items-center gap-2 pl-2 border-l border-[var(--border)]">
                        <div className="text-right hidden sm:block">
                           <p className="text-[11px] font-medium text-[var(--text-primary)] leading-none">{user?.name || user?.email || 'User'}</p>
                           <p className="text-[9px] text-[var(--text-muted)] capitalize">{isCaUser ? 'CA' : String(user?.companyRole || user?.role || 'access').replace(/_/g, ' ')}</p>
                        </div>
                        <div className="w-5 h-5 rounded bg-[var(--accent-light)] text-[var(--accent)] flex items-center justify-center font-semibold text-[9px]">
                           {user?.name ? user.name.charAt(0).toUpperCase() : 'U'}
                        </div>
                        <button
                           type="button"
                           onClick={handleLogout}
                           title="Sign out"
                           className="h-6 px-2 flex items-center gap-1 text-[10px] font-semibold text-rose-600 hover:text-white hover:bg-rose-600 border border-rose-200 hover:border-rose-600 rounded-md transition-colors"
                        >
                           <FontAwesomeIcon icon={faRightFromBracket} className="text-[9px]" />
                           <span className="hidden sm:inline">Logout</span>
                        </button>
                     </div>
                  </div>
               </div>

               {!isCaUser && <div ref={menuBarRef} className="erp-menu-bar select-none">
                  {menuSections.map((section) => {
                     const isOpen = openMenuSection === section;
                     return (
                     <div key={section} className="relative shrink-0">
                        <button
                           type="button"
                           onClick={(e) => {
                              const self = e.currentTarget;
                              flushSync(() => {
                                 setOpenMenuSection(isOpen ? null : section);
                                 setOpenFlyoutPath(null);
                              });
                              // Opened (mouse or keys): put the cursor on the first entry so the arrows work from here on.
                              if (!isOpen) focusMenuList(self.parentElement?.querySelector(':scope > .erp-menu-dropdown'));
                           }}
                           className={`erp-menu-trigger ${isOpen ? 'erp-menu-trigger--open' : ''}`}
                        >
                           {section}
                        </button>
                        {isOpen && (
                           <div className={`erp-menu-dropdown${section === 'Master' ? ' erp-menu-dropdown--jsm' : ''}`}>
                                 {visibleMenuData[section].map((item, idx) => {
                                    const renderMenuNode = (node, keyPrefix) => {
                                       const label = typeof node === 'object' ? node.label : node;
                                       const { badge, text } = parseMenuLabel(label);
                                       const kids = Array.isArray(node.children) ? node.children : null;
                                       const needsSeparator = node.separatorBefore || text === 'Closing / UnClosing Year' || text === 'Voucher Relndex';
                                       const flyoutOpen = openFlyoutPath === keyPrefix
                                          || (typeof openFlyoutPath === 'string' && openFlyoutPath.startsWith(`${keyPrefix}-`));

                                       if (kids?.length) {
                                          return (
                                             <React.Fragment key={keyPrefix}>
                                                {needsSeparator && <div className="erp-menu-separator" />}
                                                <div
                                                   className="erp-menu-item-row"
                                                   onMouseEnter={() => setOpenFlyoutPath(keyPrefix)}
                                                >
                                                   <button
                                                      type="button"
                                                      data-menu-path={keyPrefix}
                                                      aria-haspopup="menu"
                                                      className={`erp-menu-item erp-menu-item--parent ${openFlyoutPath === keyPrefix ? 'erp-menu-trigger--open' : ''}`}
                                                      onClick={(e) => {
                                                         e.stopPropagation();
                                                         // Hovering already opened this flyout, so a click must keep it open
                                                         // (toggling shut here made a click look like it did nothing).
                                                         const self = e.currentTarget;
                                                         flushSync(() => setOpenFlyoutPath(keyPrefix));
                                                         // Clicked: carry the cursor into the side list, so the arrows go on from there.
                                                         focusMenuList(self.parentElement?.querySelector(':scope > .erp-menu-flyout'));
                                                      }}
                                                   >
                                                      {badge && (
                                                         <span className="text-[9px] text-white bg-[var(--accent)] px-1 rounded font-mono shrink-0">
                                                            {badge}
                                                         </span>
                                                      )}
                                                      <span className="truncate">{text}</span>
                                                      <span className="erp-menu-chevron">{flyoutOpen ? '▾' : '▸'}</span>
                                                   </button>
                                                   {flyoutOpen && (
                                                      <div
                                                         className="erp-menu-flyout erp-menu-flyout--open"
                                                         ref={keepFlyoutOnScreen}
                                                      >
                                                         {kids.map((child, cIdx) => renderMenuNode(child, `${keyPrefix}-${cIdx}`))}
                                                      </div>
                                                   )}
                                                </div>
                                             </React.Fragment>
                                          );
                                       }

                                       return (
                                          <React.Fragment key={keyPrefix}>
                                             {needsSeparator && <div className="erp-menu-separator" />}
                                             <button
                                                type="button"
                                                data-menu-path={keyPrefix}
                                                onClick={() => {
                                                   setOpenMenuSection(null);
                                                   setOpenFlyoutPath(null);
                                                   handleMenuItemClick(node);
                                                }}
                                                className="erp-menu-item"
                                             >
                                                {badge && (
                                                   <span className="text-[9px] text-white bg-[var(--accent)] px-1 rounded font-mono shrink-0">
                                                      {badge}
                                                   </span>
                                                )}
                                                <span className="truncate">{text}</span>
                                                {node.soon && <span className="erp-menu-soon">Soon</span>}
                                             </button>
                                          </React.Fragment>
                                       );
                                    };

                                    return renderMenuNode(item, String(idx));
                                 })}
                           </div>
                        )}
                     </div>
                  );})}
                  <button
                     type="button"
                     data-menu-exit
                     className="erp-menu-trigger ml-auto text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                     onClick={handleLogout}
                  >
                     Exit
                  </button>
               </div>}

            </header>

            <div className="flex-1 overflow-y-auto lg:overflow-hidden p-2 sm:p-2.5 pb-8 lg:pb-2.5 erp-scroll-smooth relative flex flex-col justify-between">
               <TopProgressBar show={showSoftSync} />
               <div className="w-full flex-1 flex flex-col gap-2 min-h-0 erp-motion-content justify-between">
               {isCaUser ? (
                  <div className="erp-card p-6 max-w-lg">
                     <p className="text-sm font-semibold">CA Desk</p>
                     <p className="text-[12px] text-[var(--text-muted)] mt-1">You only see the reports this company allowed. Sales, purchase and accounts entry stay with the owner.</p>
                     <button type="button" className="erp-btn erp-btn-primary h-8 px-3 text-[11px] mt-3" onClick={() => toggleModal('caDashboard', true)}>Open CA Desk</button>
                  </div>
               ) : null}
               {isCaUser && caPwd.open && (
                  <div className="erp-card p-6 max-w-lg space-y-3">
                     <p className="text-sm font-semibold">Change password</p>
                     <p className="text-[12px] text-[var(--text-muted)]">Use the password the company gave you, then set a new one.</p>
                     <input type="password" value={caPwd.current} onChange={(e) => setCaPwd((p) => ({ ...p, current: e.target.value }))} placeholder="Current password" className="h-8 w-full px-2 text-[12px] rounded border border-[var(--border)]" />
                     <input type="password" value={caPwd.next} onChange={(e) => setCaPwd((p) => ({ ...p, next: e.target.value }))} placeholder="New password" className="h-8 w-full px-2 text-[12px] rounded border border-[var(--border)]" />
                     <button
                        type="button"
                        disabled={caPwdSaving}
                        className="erp-btn erp-btn-primary h-8 px-3 text-[11px]"
                        onClick={async () => {
                           setCaPwdSaving(true);
                           try {
                              await authApi.changePassword({ currentPassword: caPwd.current, newPassword: caPwd.next });
                              setCaPwd({ current: '', next: '', open: true });
                              toast.success('Password changed');
                           } catch (err) {
                              toast.error(err?.message || 'Could not change password');
                           } finally {
                              setCaPwdSaving(false);
                           }
                        }}
                     >
                        {caPwdSaving ? 'Saving…' : 'Update password'}
                     </button>
                  </div>
               )}
               {!isCaUser && (<>
               
               {user?.company?.status === 'suspended' && (
                  <div className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl border border-rose-300 bg-rose-50 text-rose-950 shadow-sm">
                     <FontAwesomeIcon icon={faTriangleExclamation} className="text-rose-600 text-base shrink-0" />
                     <div className="flex-1 min-w-[200px]">
                        <p className="text-[13px] font-bold text-rose-950">Company Subscription / License Inactive</p>
                        <p className="text-[11px] text-rose-800/90 mt-0.5">
                           Your company account is currently suspended. All your transactions and master data are safely preserved in the database. Please contact your administrator to renew or reactivate the license.
                        </p>
                     </div>
                  </div>
               )}
               {user?.company?.status !== 'suspended' && (!items?.length || items.length === 0) && (!parties?.length || parties.length === 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50/90 via-indigo-50/40 to-white text-blue-950 shadow-sm">
                     <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                           <FontAwesomeIcon icon={faWarehouse} className="text-base" />
                        </div>
                        <div>
                           <p className="text-[13px] font-bold text-blue-950">Quick Setup: Import your previous software data</p>
                           <p className="text-[11px] text-blue-800/80 mt-0.5">
                              Migrate your Parties, Items, and Opening Stock from Excel / Tally in 1 click, or download our clean template.
                           </p>
                        </div>
                     </div>
                     <div className="flex items-center gap-2">
                        <button
                           type="button"
                           className="erp-btn erp-btn-secondary h-8 px-3 text-[11px]"
                           onClick={() => downloadMasterTemplate()}
                        >
                           Download Template (.xlsx)
                        </button>
                        <button
                           type="button"
                           className="erp-btn erp-btn-primary h-8 px-4 text-[11px] bg-blue-600 hover:bg-blue-700 text-white shadow-sm"
                           onClick={() => setModals((prev) => ({ ...prev, dataImport: true, dataImportEntity: 'auto' }))}
                        >
                           📥 Import Data Now
                        </button>
                     </div>
                  </div>
               )}
               {showDashboardSkeleton ? (
                  <CardGridLoader count={7} />
               ) : (
               <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2 erp-motion-stagger">
                   {[
                      { 
                         label: `Sales FY ${dashboardSummary?.currentFy || ''} (Taxable)`, 
                         value: dashboardSummary?.salesFy?.amount, 
                         sub: dashboardSummary?.salesFy?.count != null ? `${dashboardSummary.salesFy.count} bills` : null,
                         iconBg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20',
                         svg: (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                               <path d="M22 7L13.5 15.5L8.5 10.5L2 17" />
                               <polyline points="16 7 22 7 22 13" />
                            </svg>
                         )
                      },
                      { 
                         label: 'Sales Today', 
                         value: dashboardSummary?.salesToday?.amount, 
                         sub: dashboardSummary?.salesToday?.count != null ? `${dashboardSummary.salesToday.count} bills` : null,
                         iconBg: 'bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20',
                         svg: (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                               <path d="M22 7L13.5 15.5L8.5 10.5L2 17" />
                               <polyline points="16 7 22 7 22 13" />
                            </svg>
                         )
                      },
                      { 
                         label: 'Purchase Today', 
                         value: dashboardSummary?.purchaseToday?.amount, 
                         sub: dashboardSummary?.purchaseToday?.count != null ? `${dashboardSummary.purchaseToday.count} bills` : null,
                         iconBg: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20',
                         svg: (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                               <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
                               <line x1="3" y1="6" x2="21" y2="6" />
                               <path d="M16 10a4 4 0 0 1-8 0" />
                            </svg>
                         )
                      },
                      { 
                         label: 'Cash / Receipts', 
                         value: dashboardSummary?.cashToday,
                         iconBg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20',
                         svg: (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                               <rect x="2" y="6" width="20" height="12" rx="2" />
                               <circle cx="12" cy="12" r="3" />
                               <path d="M6 12h.01M18 12h.01" />
                            </svg>
                         )
                      },
                      { 
                         label: 'Receivable', 
                         value: dashboardSummary?.receivable,
                         iconBg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20',
                         svg: (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                               <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                            </svg>
                         )
                      },
                      { 
                         label: 'Payable', 
                         value: dashboardSummary?.payable,
                         iconBg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20',
                         svg: (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                               <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                               <polyline points="14 2 14 8 20 8" />
                               <line x1="16" y1="13" x2="8" y2="13" />
                               <line x1="16" y1="17" x2="8" y2="17" />
                               <polyline points="10 9 9 9 8 9" />
                            </svg>
                         )
                      },
                      { 
                         label: 'Low Stock Lots', 
                         value: dashboardSummary?.lowStockLots, 
                         raw: true,
                         iconBg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20',
                         svg: (
                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                               <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                               <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                               <line x1="12" y1="22.08" x2="12" y2="12" />
                            </svg>
                         )
                      },
                   ].map((card) => (
                      <div key={card.label} className="erp-card p-2 sm:p-2.5 flex items-center justify-between gap-2 group hover:border-slate-300 dark:hover:border-slate-600 transition-all hover:shadow-xs">
                         <div className="min-w-0 flex-1">
                            <p className="text-[9px] uppercase tracking-wide text-[var(--text-muted)] font-semibold">{card.label}</p>
                            <p className="text-[13px] sm:text-[14px] font-bold text-[var(--text-primary)] mt-0.5 tabular-nums truncate">
                               <AnimatedCounter value={card.value} isCurrency={!card.raw} />
                            </p>
                            {card.sub && <p className="text-[9px] text-[var(--text-muted)] mt-0.5 font-medium">{card.sub}</p>}
                         </div>
                         <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 ${card.iconBg} group-hover:scale-105 transition-transform`}>
                            {card.svg}
                         </div>
                      </div>
                   ))}
                </div>
                )}

                {/* Modern ERP Operations Command Hub & Live Recent Activity */}
                <div className="flex-1 w-full min-h-[380px] lg:min-h-[420px] relative rounded-2xl overflow-hidden border border-slate-200/80 dark:border-[var(--border)] shadow-sm flex flex-col lg:flex-row items-stretch select-none bg-white dark:bg-[var(--bg-card)]">
                   {/* Live Recent Activity Card (Left side) */}
                   <div className="w-full lg:w-[320px] xl:w-[335px] shrink-0 bg-slate-50/70 dark:bg-[var(--bg-card)] border-b lg:border-b-0 lg:border-r border-slate-200/80 dark:border-[var(--border)] p-3 sm:p-3.5 shadow-none relative flex flex-col justify-between z-10 max-h-[380px] lg:max-h-none">
                      {showDashboardSkeleton && (
                         <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 dark:bg-[var(--bg-card)]/80 rounded-[inherit]">
                            <InlineLoader message="Loading activity…" />
                         </div>
                      )}
                      {showSoftSync && !showDashboardSkeleton && (
                         <div className="absolute top-2.5 right-3 z-10">
                            <InlineLoader message="Updating…" />
                         </div>
                      )}
                      <div>
                         <div className="flex items-center justify-between mb-2.5">
                            <h3 className="text-[12px] font-bold text-slate-800 dark:text-[var(--text-primary)] flex items-center gap-1.5">
                               <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                               Recent Activity
                            </h3>
                            <span className="text-[9px] font-semibold text-slate-400 uppercase tracking-wider">Live Feed</span>
                         </div>

                         {recentActivity.length > 0 ? (
                            <div className="space-y-2">
                               {recentActivity.slice(0, 6).map((act, i) => (
                                  <div key={i} className="flex items-start justify-between gap-2 p-1.5 rounded-lg hover:bg-white/90 dark:hover:bg-slate-800/40 transition-colors">
                                     <div className="flex items-start gap-2 min-w-0 flex-1">
                                        <span className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-[var(--accent)] mt-1.5 shrink-0" />
                                        <div className="min-w-0 flex-1">
                                           <div className="text-[11px] font-semibold text-slate-800 dark:text-[var(--text-primary)] leading-tight truncate">
                                              {act.text}
                                           </div>
                                           <div className="text-[9px] text-slate-400 dark:text-[var(--text-muted)] mt-0.5 font-medium">
                                              {act.time}
                                           </div>
                                        </div>
                                     </div>

                                     {act.type && (
                                        <span className={`px-2 py-0.5 rounded text-[9px] font-bold shrink-0 ${
                                           act.type === 'sales'
                                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400 border border-emerald-200/50'
                                              : act.type === 'purchase'
                                              ? 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-400 border border-sky-200/50'
                                              : act.type === 'job'
                                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-400 border border-indigo-200/50'
                                              : 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                                        }`}>
                                           {act.type === 'sales' ? 'Sales' : act.type === 'purchase' ? 'Purchase' : act.type === 'job' ? 'Mill / Job' : 'General'}
                                        </span>
                                     )}
                                  </div>
                               ))}
                            </div>
                         ) : (
                            <div className="flex flex-col items-center justify-center py-8 text-center">
                               <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">No recent transactions yet</p>
                               <p className="text-[10px] text-slate-400 mt-0.5">Your sales, purchases and mill chalans will appear here live</p>
                            </div>
                         )}
                      </div>

                      {showRecordsHub && (
                         <div className="pt-2 mt-2 border-t border-slate-200/60 dark:border-[var(--border)]">
                            <button
                               type="button"
                               onClick={() => openRecordsHub('sales')}
                               className="text-[11px] font-bold text-blue-600 dark:text-[var(--accent)] hover:underline flex items-center gap-1.5"
                            >
                               <span>View all records</span>
                               <span>→</span>
                            </button>
                         </div>
                      )}
                   </div>

                   {/* Right side: JSM's desktop — company block, the five GST shortcuts and the support lines */}
                   <div className="erp-jsm-desk flex-1 flex flex-col justify-between select-none">
                      <div className="erp-jsm-desk__company">
                         <p className="erp-jsm-desk__name">{(user?.companyName || user?.company?.name || companySettings?.legalName || companySettings?.shortName || companyMeta?.name || 'Company').toUpperCase()}</p>
                         {companySettings?.financialYear && <p className="erp-jsm-desk__year">( {companySettings.financialYear} )</p>}
                         {(user?.company?.coCode || companySettings?.codeRef) && <p className="erp-jsm-desk__code">{user?.company?.coCode || companySettings?.codeRef}</p>}
                         {lastSynced && <p className="erp-jsm-desk__backup">LAST SYNC DATE : {formatDeskStamp(lastSynced)}</p>}
                      </div>
                      <div className="erp-jsm-desk__icons">
                         {[
                            { id: 'gst3bMonthly', label: '3B MONTHLY', glyph: '₹' },
                            { id: 'gstr1', label: 'GSTR-1', glyph: '🧾' },
                            { id: 'gst2bMatching', label: '2B MATCHING', glyph: '⚖' },
                            { id: 'gst3bDetail', label: '3B DETAIL', glyph: '📋' },
                            { id: 'gstr1Errorchek', label: 'R-1 ERRORCHEK', glyph: '🔍' },
                         ].map((ic) => (
                            <button
                               key={ic.id}
                               type="button"
                               className="erp-jsm-desk__icon"
                               onDoubleClick={() => toggleModal(ic.id, true)}
                               onClick={() => toggleModal(ic.id, true)}
                            >
                               <span className="erp-jsm-desk__glyph" aria-hidden>{ic.glyph}</span>
                               <span className="erp-jsm-desk__label">{ic.label}</span>
                            </button>
                         ))}
                      </div>
                      <div className="erp-jsm-desk__support">
                         <p>SUPPORT TIME: [11:00 am to 7:00 pm]</p>
                         <p>PH.NO. : <a href="tel:+919876543210">+91 98765 43210</a></p>
                         <p>
                            <a href="https://wa.me/919876543210" target="_blank" rel="noopener noreferrer">WHATSAPP</a>
                            {' · '}
                            <button type="button" onClick={() => setModals((prev) => ({ ...prev, downloadDesktop: true }))}>DESKTOP .EXE</button>
                         </p>
                      </div>
                   </div>
                </div>
                </>)}
               </div>
            </div>
         
         {/* Floating Modern Round Notification Pill for Complete Company Setup */}
         {!isCaUser && setupGaps.length > 0 && (
            <div 
               className="fixed bottom-9 right-5 z-40 flex items-center justify-end select-none pointer-events-auto"
               onMouseEnter={() => {
                  if (setupTimerRef.current) clearTimeout(setupTimerRef.current);
               }}
               onMouseLeave={() => {
                  if (setupAlertOpen) {
                     if (setupTimerRef.current) clearTimeout(setupTimerRef.current);
                     setupTimerRef.current = setTimeout(() => setSetupAlertOpen(false), 2000);
                  }
               }}
            >
               {/* Slide-out / Pop Notification Pill (2-3 seconds auto show, then tucks back) */}
               <div
                  className={`transition-all duration-500 ease-in-out flex items-center overflow-hidden shadow-2xl rounded-full border border-amber-300/80 dark:border-amber-500/40 bg-gradient-to-r from-amber-500 via-amber-600 to-orange-500 text-white ${
                     setupAlertOpen
                        ? 'max-w-[480px] opacity-100 px-3.5 py-1.5 mr-2 translate-x-0'
                        : 'max-w-0 opacity-0 px-0 py-0 mr-0 translate-x-6 pointer-events-none'
                  }`}
               >
                  <div className="flex items-center gap-2.5 min-w-[270px] sm:min-w-[310px]">
                     <span className="relative flex h-2.5 w-2.5 shrink-0">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-white"></span>
                     </span>
                     <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold tracking-tight text-white leading-tight truncate">
                           Complete Company Setup
                        </p>
                        <p className="text-[10px] text-amber-100 font-medium truncate">
                           Missing: {setupGaps.join(' · ')}
                        </p>
                     </div>
                     <button
                        type="button"
                        onClick={() => {
                           setSetupAlertOpen(false);
                           openSettings('company');
                        }}
                        className="h-6 px-2.5 rounded-full bg-white text-amber-800 text-[10px] font-bold hover:bg-amber-50 active:scale-95 shadow-xs shrink-0 transition-transform"
                     >
                        Setup Now
                     </button>
                     <button
                        type="button"
                        onClick={() => setSetupAlertOpen(false)}
                        title="Tuck inside"
                        className="text-amber-200 hover:text-white text-xs px-1 py-0.5 ml-0.5 shrink-0"
                     >
                        ✕
                     </button>
                  </div>
               </div>

               {/* Sleek Glowing Circular Pop Notification Trigger */}
               <button
                  type="button"
                  onClick={() => setSetupAlertOpen((prev) => !prev)}
                  title={`Company Setup Incomplete (${setupGaps.length} missing). Click to configure.`}
                  className="group relative w-11 h-11 rounded-full bg-gradient-to-tr from-amber-500 to-amber-600 text-white shadow-lg shadow-amber-500/35 border-2 border-white dark:border-slate-800 flex items-center justify-center cursor-pointer hover:scale-108 active:scale-95 transition-all duration-200 shrink-0"
               >
                  {/* Glowing Animated Ping Badge */}
                  <span className="absolute -top-1 -right-1 flex h-4 w-4">
                     <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                     <span className="relative inline-flex rounded-full h-4 w-4 bg-rose-500 text-[9px] font-bold text-white items-center justify-center shadow-xs">
                        {setupGaps.length}
                     </span>
                  </span>

                  <svg className="w-5 h-5 text-white animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
               </button>
            </div>
         )}

         </main>

         {/* Modals — daily path is eager; rare screens stay in Suspense */}
         <SalesModal
            isOpen={modals.sales}
            onClose={() => {
               setSalesInitialData(null);
               toggleModal('sales', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm);
            }}
            initialData={salesInitialData}
            selectedBook={selectedBooks.sales?.name}
            readOnly={!permissions.canSave || mobileViewOnly}
            onChangeBook={() => promptChangeBook('sales')}
         />
         <PurchaseModal 
            isOpen={modals.purchase} 
            onClose={() => {
               setPurchaseInitialData(null);
               toggleModal('purchase', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm);
            }}
            initialData={purchaseInitialData}
            selectedBook={selectedBooks.purchase?.name} 
            readOnly={!permissions.canSave || mobileViewOnly} 
            onChangeBook={() => promptChangeBook('purchase')}
            onOpenSales={(data) => {
               setSalesInitialData(data || null);
               minimizeErpWindow('purchase');
               yieldOtherWindows('sales');
               toggleModal('sales', true);
               focusErpWindow('sales');
            }}
            onOpenJobIssue={(data) => {
               setJobIssueInitialData(data || { fromPurchase: true });
               yieldOtherWindows('jobIssue');
               toggleModal('jobIssue', true);
               focusErpWindow('jobIssue');
            }}
            onOpenMillIssue={(data) => {
               setMillIssueInitialData(data || null);
               yieldOtherWindows('millIssue');
               toggleModal('millIssue', true);
            }}
         />

         <CashBankBookModal
            isOpen={modals.cashBook}
            onClose={() => { setVoucherInitialId(null); toggleModal('cashBook', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            bookKind="cash"
            initialType="Receipt"
            initialVoucherId={voucherInitialId}
            selectedBook={selectedBooks.cashBook}
            readOnly={!permissions.canSave || mobileViewOnly}
         />
         <CashBankBookModal
            isOpen={modals.bankBook}
            onClose={() => { setVoucherInitialId(null); toggleModal('bankBook', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            bookKind="bank"
            initialType="Receipt"
            initialVoucherId={voucherInitialId}
            selectedBook={selectedBooks.bankBook}
            readOnly={!permissions.canSave || mobileViewOnly}
         />
         <CashBankBookModal
            isOpen={modals.receipt}
            onClose={() => { setVoucherInitialId(null); toggleModal('receipt', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            bookKind="bank"
            initialType="Receipt"
            initialVoucherId={voucherInitialId}
            selectedBook={selectedBooks.receipt}
            readOnly={!permissions.canSave || mobileViewOnly}
         />
         <CashBankBookModal
            isOpen={modals.payment}
            onClose={() => { setVoucherInitialId(null); toggleModal('payment', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            bookKind="bank"
            initialType="Payment"
            initialVoucherId={voucherInitialId}
            selectedBook={selectedBooks.payment}
            readOnly={!permissions.canSave || mobileViewOnly}
         />
         <CashBankBookModal
            isOpen={modals.cashPayment}
            onClose={() => { setVoucherInitialId(null); toggleModal('cashPayment', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            bookKind="cash"
            initialType="Payment"
            initialVoucherId={voucherInitialId}
            selectedBook={selectedBooks.cashPayment}
            readOnly={!permissions.canSave || mobileViewOnly}
         />
         <CashBankBookModal
            isOpen={modals.cashReceipt}
            onClose={() => { setVoucherInitialId(null); toggleModal('cashReceipt', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            bookKind="cash"
            initialType="Receipt"
            initialVoucherId={voucherInitialId}
            selectedBook={selectedBooks.cashReceipt}
            readOnly={!permissions.canSave || mobileViewOnly}
         />
         <IssueModal
            isOpen={modals.millIssue}
            onClose={() => {
               setMillIssueInitialData(null);
               toggleModal('millIssue', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            selectedBook={selectedBooks.millIssue?.name}
            initialData={millIssueInitialData}
         />
         <ReceiveModal
            isOpen={modals.millRec}
            onClose={() => { setJobInitialId(null); toggleModal('millRec', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            selectedBook={selectedBooks.millRec?.name}
            initialJobId={jobInitialId}
            onOpenPayment={(partyId) => {
               setVoucherInitialId(null);
               openModalDirect('payment');
            }}
         />
         <UpdateModal
            isOpen={modals.jobIssue}
            onClose={() => {
               setJobIssueInitialData(null);
               toggleModal('jobIssue', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            selectedBook={selectedBooks.jobIssue?.name}
            initialData={jobIssueInitialData}
         />
         <JobReceiptModal
            isOpen={modals.jobRec}
            onClose={() => { setJobInitialId(null); toggleModal('jobRec', false); if (modals.ledger) focusErpWindow('ledger'); else if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm); }}
            selectedBook={selectedBooks.jobRec?.name}
            initialJobId={jobInitialId}
            onOpenPayment={(partyId) => {
               setVoucherInitialId(null);
               openModalDirect('payment');
            }}
         />
         <ProcessUpdateModal isOpen={modals.updateJob} onClose={() => toggleModal('updateJob', false)} />
         <BankReconciliationModal isOpen={!!modals.bankRecon} onClose={() => toggleModal('bankRecon', false)} />
         <LedgerModal
            isOpen={modals.ledger}
            onClose={() => {
               setLedgerOpenSeed(null);
               toggleModal('ledger', false); if (jsmReportForm) focusErpWindow('jsm-grid-' + jsmReportForm);
            }}
            initialLedgerId={ledgerOpenSeed?.ledgerId || null}
            initialAccountText={ledgerOpenSeed?.name || ''}
            autoRun
            onOpenJournal={() => {
                openModalDirect('journal');
                focusErpWindow('journal');
             }}
            onOpenPayment={(data) => {
               const docNo = data?.voucherNo || data?.docNo || data?.row?.billVoucherNo || '';
               const refId = ledgerRefId(data?.row);
               const found = findByIdThenNo(vouchers, refId, (v) => docNo && (v.voucherNo === docNo || v.billNo === docNo) && (v.voucherType || v.type || 'Payment') === 'Payment');
               const vId = found?._id || refId || null;
               setVoucherInitialId(vId);
                              const isCash = String(data?.row?.particulars || '').toLowerCase().includes('cash') || docNo.startsWith('CPV') || (found && found.bookKind === 'cash');
               if (isCash) {
                  openModalDirect('cashPayment');
                  focusErpWindow('cashbank-cash-Payment');
               } else {
                  openModalDirect('payment');
                  focusErpWindow('cashbank-bank-Payment');
               }
            }}
            onOpenJob={(data) => {
               const refId = ledgerRefId(data?.row);
               const docNo = String(data?.docNo || data?.row?.billVoucherNo || '');
               const jobs = useStore.getState().jobWorkEntries || [];
               const found = jobs.find((j) => refId && idOf(j._id || j.id) === refId)
                  || jobs.find((j) => docNo && (String(j.billGpNo || '') === docNo || String(j.jobCardNo || '') === docNo));
               if (!found) {
                  toast.info(`Bill #${docNo}`);
                  return;
               }
               const isJobWork = String(found.processType || '') === 'Job Work';
               setJobInitialId(idOf(found._id || found.id));
               openModalDirect(isJobWork ? 'jobRec' : 'millRec');
                focusErpWindow(isJobWork ? 'jobRec' : 'millRec');
            }}
            onOpenReceipt={(data) => {
               const docNo = data?.voucherNo || data?.docNo || data?.row?.billVoucherNo || '';
               const refId = ledgerRefId(data?.row);
               const found = findByIdThenNo(vouchers, refId, (v) => docNo && (v.voucherNo === docNo || v.billNo === docNo) && (v.voucherType || v.type || 'Receipt') === 'Receipt');
               const vId = found?._id || refId || null;
               setVoucherInitialId(vId);
                              const isCash = String(data?.row?.particulars || '').toLowerCase().includes('cash') || docNo.startsWith('CRV') || (found && found.bookKind === 'cash');
               if (isCash) {
                  openModalDirect('cashReceipt');
                  focusErpWindow('cashbank-cash-Receipt');
               } else {
                  openModalDirect('receipt');
                  focusErpWindow('cashbank-bank-Receipt');
               }
            }}
            onOpenSales={async (data) => {
               const docNo = data?.invoiceNo || data?.docNo || data?.voucherNo || data?.row?.billVoucherNo || '';
               const refId = ledgerRefId(data?.row);
               const found = await resolveSaleDoc(sales, refId, docNo);
               if (!found) {
                  toast.error('Sales bill could not be opened');
                  return;
               }
                              setSalesInitialData(found);
               openModalDirect('sales');
               focusErpWindow('sales');
            }}
            onOpenPurchase={async (data) => {
               const docNo = data?.invoiceNo || data?.docNo || data?.voucherNo || data?.row?.billVoucherNo || '';
               const refId = ledgerRefId(data?.row);
               const found = await resolvePurchaseDoc(purchases, refId, docNo);
               if (!found) {
                  toast.error('Purchase bill could not be opened');
                  return;
               }
                              setPurchaseInitialData(found);
               openModalDirect('purchase');
               focusErpWindow('purchase');
            }}
            onOpenNote={async (data) => {
               const docNo = data?.docNo || data?.voucherNo || data?.row?.billVoucherNo || '';
               const refId = ledgerRefId(data?.row);
               const hint = `${data?.row?.remarks || ''} ${data?.row?.narration || ''} ${docNo}`;
               const found = await resolveNoteDoc(notes, refId, docNo, hint);
               if (!found) {
                  toast.warning('Discount note is not saved on this line. Opening the voucher instead.');
                  minimizeErpWindow('ledger');
                  const vt = String(data?.row?.voucherType || data?.row?.refType || '').toLowerCase();
                  if (vt.includes('payment')) {
                     const vId = refId || null;
                     setVoucherInitialId(vId);
                     openModalDirect('payment');
                     focusErpWindow('cashbank-bank-Payment');
                  } else {
                     setVoucherInitialId(refId || null);
                     openModalDirect('receipt');
                     focusErpWindow('cashbank-bank-Receipt');
                  }
                  return;
               }
               minimizeErpWindow('ledger');
               setNoteInitialId(found._id || found.id);
               setModals((prev) => ({
                  ...prev,
                  note: true,
                  noteType: found.noteType || prev.noteType,
                  noteSide: found.noteSide || prev.noteSide || 'Sales',
               }));
               yieldOtherWindows('note');
               const noteWindowId = `note-${found.noteSide || 'Sales'}-${found.noteType || 'Credit'}`;
               setTimeout(() => focusErpWindow(noteWindowId), 40);
            }}
            onOpenOutstanding={(data) => {
               setOutstandingSeed({
                  partyId: data?.partyId || '',
                  partyName: data?.partyName || '',
                  osType: data?.osType || 'receivable',
               });
               setModals((prev) => ({ ...prev, partyOsReport: true }));
            }}
         />
         <AccountMasterModal isOpen={modals.accountMaster} onClose={() => toggleModal('accountMaster', false)} readOnly={permissions.readOnlyMasters || mobileViewOnly} />
         <AccountGroupMasterModal isOpen={modals.accountGroupMaster} onClose={() => toggleModal('accountGroupMaster', false)} readOnly={permissions.readOnlyMasters || mobileViewOnly} />
         <ItemMasterModal isOpen={modals.itemMaster} onClose={() => toggleModal('itemMaster', false)} readOnly={permissions.readOnlyMasters || mobileViewOnly} />
         {(modals.outstanding || modals.outstandingSalesFull) && (
            <OutstandingReportModal
               isOpen={Boolean(modals.outstanding || modals.outstandingSalesFull)}
               onClose={() => {
                  setOutstandingSeed(null);
                  setModals(prev => ({ ...prev, outstanding: false, outstandingSalesFull: false }));
               }}
               type={outstandingSeed?.osType || 'receivable'}
               directPartyId={outstandingSeed?.partyId || ''}
               directPartyName={outstandingSeed?.partyName || ''}
               onOpenBill={onOpenOutstandingBill}
            />
         )}
         {modals.partyOsReport && outstandingSeed?.partyId && (
            <OutstandingReportModal
               isOpen
               type={outstandingSeed.osType || 'receivable'}
               directPartyId={outstandingSeed.partyId}
               directPartyName={outstandingSeed.partyName || ''}
               onOpenBill={onOpenOutstandingBill}
               onClose={() => {
                  setOutstandingSeed(null);
                  setModals((prev) => ({ ...prev, partyOsReport: false }));
               }}
            />
         )}
         {modals.outstandingPurchaseFull && (
            <OutstandingReportModal
               isOpen={modals.outstandingPurchaseFull}
               onClose={() => setModals(prev => ({ ...prev, outstandingPurchaseFull: false }))}
               type="payable"
            />
         )}
         {modals.outstandingProcessFull && (
            <OutstandingReportModal
               isOpen={modals.outstandingProcessFull}
               onClose={() => setModals(prev => ({ ...prev, outstandingProcessFull: false }))}
               type="process"
            />
         )}
         {modals.outstandingJobworkFull && (
            <OutstandingReportModal
               isOpen={modals.outstandingJobworkFull}
               onClose={() => setModals(prev => ({ ...prev, outstandingJobworkFull: false }))}
               type="jobwork"
            />
         )}
         {modals.systemUtilities && (
            <SystemUtilitiesModal
               isOpen={modals.systemUtilities}
               initialTab={modals.utilitiesTab || 'yearClose'}
               onClose={() => setModals(prev => ({ ...prev, systemUtilities: false }))}
            />
         )}
         {modals.zTrial && (
            <TrialBalanceModal
               isOpen={modals.zTrial}
               onClose={() => setModals(prev => ({ ...prev, zTrial: false }))}
            />
         )}
         {modals.finalReport && (
            <FinalReportsModal
               key={finalReportKind}
               isOpen
               kind={finalReportKind}
               onClose={() => setModals(prev => ({ ...prev, finalReport: false }))}
               onOpenLedger={onOpenReportLedger}
            />
         )}
         {modals.fasCheck && (
            <FasCheckReportsModal
               key={fasCheckKind}
               isOpen
               kind={fasCheckKind}
               onClose={() => setModals(prev => ({ ...prev, fasCheck: false }))}
            />
         )}
         {modals.companySwitch && (
            <CompanySwitchModal
               isOpen
               panel={companyPanel}
               onClose={() => setModals(prev => ({ ...prev, companySwitch: false }))}
            />
         )}
         {modals.companyMaster && (
            <CompanyMasterModal
               isOpen
               initialCompanyId={user?.companyId}
               onClose={() => setModals(prev => ({ ...prev, companyMaster: false }))}
            />
         )}
         {modals.stockLedger && (
            <StockLedgerModal
               key={stockLedgerKind}
               isOpen
               kind={stockLedgerKind}
               onClose={() => setModals(prev => ({ ...prev, stockLedger: false }))}
            />
         )}
         <PartyModal isOpen={modals.party} onClose={() => toggleModal('party', false)} />
         <BookMasterModal isOpen={modals.bookMaster} onClose={() => toggleModal('bookMaster', false)} readOnly={permissions.readOnlyMasters || mobileViewOnly} />

         {/* Lazy-only island — must NOT wrap Sales/Purchase or clicks go blank */}
         <Suspense fallback={null}>
            {modals.gstComplianceReports && (
               <GstComplianceReportsModal
                  isOpen={modals.gstComplianceReports}
                  onClose={() => setModals(prev => ({ ...prev, gstComplianceReports: false }))}
               />
            )}
            {modals.lotNoEntry && (
               <LotNoEntryModal
                  isOpen={modals.lotNoEntry}
                  onClose={() => setModals(prev => ({ ...prev, lotNoEntry: false }))}
               />
            )}
            {modals.issueMultiple && (
               <IssueMultipleModal
                  isOpen={modals.issueMultiple}
                  onClose={() => setModals(prev => ({ ...prev, issueMultiple: false }))}
               />
            )}
            {modals.cuttingEntry && (
               <CuttingBeamEntryModal
                  isOpen={modals.cuttingEntry}
                  onClose={() => setModals(prev => ({ ...prev, cuttingEntry: false }))}
                  mode="cutting"
               />
            )}
            {modals.beamEntry && (
               <CuttingBeamEntryModal
                  isOpen={modals.beamEntry}
                  onClose={() => setModals(prev => ({ ...prev, beamEntry: false }))}
                  mode="beam"
               />
            )}
            {modals.gstinJsm && <GstinJsmReport isOpen kind={gstinJsmKind} onClose={() => toggleModal('gstinJsm', false)} onOpenRow={onOpenGstinRow} />}
            {modals.gst3bMonthly && <Gst3bMonthlyModal isOpen onClose={() => toggleModal('gst3bMonthly', false)} />}
            {modals.gstr1 && <Gstr1Modal isOpen onClose={() => toggleModal('gstr1', false)} onOpenInvoice={onOpenGstr1Invoice} />}
            {modals.gstReports && (
               <GstReportsHub
                  isOpen
                  onClose={() => toggleModal('gstReports', false)}
                  initialReport={gstHubInitialReport || 'gstr1'}
                  excelVersion={gstExcelVersion}
                  onOpenJsmReport={(form) => { toggleModal('gstReports', false); setJsmReportForm(form); }}
               />
            )}
            {modals.gst2bMatching && <Gst2bMatchingModal isOpen onClose={() => toggleModal('gst2bMatching', false)} />}
            {modals.gst3bDetail && <Gst3bDetailModal isOpen onClose={() => toggleModal('gst3bDetail', false)} />}
            {modals.gstr1Errorchek && <Gstr1ErrorChekModal isOpen onClose={() => toggleModal('gstr1Errorchek', false)} />}
            {modals.gstCompliance && <GstComplianceModal isOpen onClose={() => toggleModal('gstCompliance', false)} />}
            {modals.gstinReports && (
               <GstinReportsPage
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, gstinReports: false }))}
                  initialSection={modals.gstinReportsSection || 'sales'}
               />
            )}
            {modals.gstr2 && (
               <Gstr2ReportModal isOpen onClose={() => setModals(prev => ({ ...prev, gstr2: false }))} />
            )}
            {modals.gstr9 && (
               <Gstr9ReportModal isOpen onClose={() => setModals(prev => ({ ...prev, gstr9: false }))} />
            )}
            {modals.ewayBill && (
               <EWayBillHub isOpen onClose={() => setModals(prev => ({ ...prev, ewayBill: false }))} />
            )}
            {modals.caDashboard && (
               <CADashboardModal
                  isOpen
                  onClose={() => toggleModal('caDashboard', false)}
                  onOpenGstr1={() => { toggleModal('caDashboard', false); toggleModal('gstr1', true); }}
                  onOpenGstr2={() => { toggleModal('caDashboard', false); toggleModal('gst2bMatching', true); }}
                  onOpenGstr3b={() => { toggleModal('caDashboard', false); toggleModal('gst3bMonthly', true); }}
               />
            )}
            {modals.visit && <VisitLogModal isOpen onClose={() => toggleModal('visit', false)} />}
            {modals.inventoryPage && (
               <Modal isOpen={modals.inventoryPage} onClose={() => toggleModal('inventoryPage', false)} title="Inventory Stock Control" className="max-w-[90vw]">
                  <div className="bg-[var(--bg-card)] p-2 rounded-[2.5rem] overflow-hidden">
                     <InventoryPage />
                  </div>
               </Modal>
            )}
            {modals.jobWorker && (
               <Modal isOpen={modals.jobWorker} onClose={() => toggleModal('jobWorker', false)} title="Processing Partner Registry" className="max-w-[90vw]">
                  <div className="bg-[var(--bg-card)] p-10 rounded-[2.5rem]">
                     <JobWorkerMaster />
                  </div>
               </Modal>
            )}
         </Suspense>

         {/* Module Placeholder Modal */}
         <Modal
            isOpen={modals.placeholder}
            onClose={() => toggleModal('placeholder', false)}
            title={placeholderName}
            className="max-w-sm"
            footer={
               <button type="button" className="erp-btn erp-btn-primary" onClick={() => toggleModal('placeholder', false)}>
                  OK
               </button>
            }
         >
            <div className="erp-modal-body text-center py-4">
               <FontAwesomeIcon icon={faTriangleExclamation} className="text-2xl text-[var(--amber)] mb-3" />
               <p className="text-body text-[var(--text-secondary)]">
                  This menu item is not wired in your plan or is still being built. Use Sales, Purchase, GST reports, or ask your admin to enable the module.
               </p>
            </div>
         </Modal>

         {/* Book Selection Modal */}
         <BookSelectionModal
            isOpen={bookSelection.isOpen}
            onClose={() => setBookSelection({ isOpen: false, module: null, bookModule: null })}
            moduleName={bookSelection.bookModule || bookSelection.module}
            onSelectBook={handleSelectBook}
            bookFilter={
              ['cashBook', 'cashPayment', 'cashReceipt'].includes(bookSelection.module)
                ? (b) => /cash/i.test(b.name || '') || b.accountType === 'Cash'
                : null
            }
         />

         {/* New Database-Connected Modals */}
         {/* masters JSM has as their own form open in the JSM-drawn window */}
         {JSM_SUBMASTER_FORMS[modals.genericMasterType] ? (
            <JsmSubMasterWindow
               isOpen={modals.genericMaster}
               onClose={() => setModals(prev => ({ ...prev, genericMaster: false }))}
               type={modals.genericMasterType}
               readOnly={permissions.readOnlyMasters || mobileViewOnly}
            />
         ) : (
            <GenericMasterModal
               isOpen={modals.genericMaster}
               onClose={() => setModals(prev => ({ ...prev, genericMaster: false }))}
               type={modals.genericMasterType}
               readOnly={permissions.readOnlyMasters || mobileViewOnly}
            />
         )}
         <OpeningBalanceModal
            isOpen={modals.openingBalance}
            onClose={() => setModals(prev => ({ ...prev, openingBalance: false }))}
            readOnly={permissions.readOnlyMasters || mobileViewOnly}
         />
         <OpeningStockModal
            isOpen={modals.openingStock}
            onClose={() => setModals(prev => ({ ...prev, openingStock: false }))}
            readOnly={permissions.readOnlyMasters || mobileViewOnly}
         />
         <WarehouseMasterModal
            isOpen={modals.warehouseMaster}
            onClose={() => setModals(prev => ({ ...prev, warehouseMaster: false }))}
            readOnly={permissions.readOnlyMasters || mobileViewOnly}
         />
         <MergeMasterModal
            isOpen={modals.mergeMaster}
            initialEntity={modals.mergeEntity}
            onClose={() => setModals(prev => ({ ...prev, mergeMaster: false }))}
         />
         <DataImportModal
            isOpen={modals.dataImport}
            onClose={() => setModals(prev => ({ ...prev, dataImport: false }))}
            initialEntity={modals.dataImportEntity || 'auto'}
         />
         <DownloadDesktopModal
            isOpen={modals.downloadDesktop}
            onClose={() => setModals(prev => ({ ...prev, downloadDesktop: false }))}
         />
         <Suspense fallback={null}>
            {modals.purchaseEngine && (
               <PurchaseEngineModal
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, purchaseEngine: false }))}
               />
            )}
            {modals.inventoryEngine && (
               <InventoryEngineModal
                  isOpen
                  initialTab={modals.inventoryEngineTab}
                  onClose={() => setModals(prev => ({ ...prev, inventoryEngine: false }))}
               />
            )}
            {modals.productionEngine && (
               <ProductionEngineModal
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, productionEngine: false }))}
                  initialTab={productionEngineTab}
               />
            )}
            {modals.salesEngine && (
               <SalesEngineModal
                  isOpen
                  initialTab={modals.salesEngineTab}
                  onClose={() => setModals(prev => ({ ...prev, salesEngine: false }))}
               />
            )}
            {modals.automationEngine && (
               <AutomationEngineModal
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, automationEngine: false }))}
               />
            )}
            {modals.stage2Ops && (
               <Stage2OpsModal
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, stage2Ops: false }))}
               />
            )}
            {modals.enterprisePlatform && (
               <EnterprisePlatformModal
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, enterprisePlatform: false }))}
               />
            )}
            {modals.infrastructure && (
               <InfrastructureModal
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, infrastructure: false }))}
               />
            )}
            {modals.commercialRelease && (
               <CommercialReleaseModal
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, commercialRelease: false }))}
               />
            )}
            {modals.enterpriseTesting && (
               <EnterpriseTestingDashboard
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, enterpriseTesting: false }))}
               />
            )}
            {modals.onboardingWizard && (
               <OnboardingWizard
                  isOpen
                  onClose={() => setModals(prev => ({ ...prev, onboardingWizard: false }))}
               />
            )}
         </Suspense>
         <OrderModal 
            isOpen={modals.order} 
            onClose={() => setModals(prev => ({ ...prev, order: false }))} 
            initialType={modals.orderType} 
         />
         <ReturnModal 
            key={`return-${modals.returnType || 'Sales'}`}
            isOpen={modals.returnInv} 
            onClose={() => setModals(prev => ({ ...prev, returnInv: false }))} 
            initialType={modals.returnType} 
         />
         <NoteModal
            isOpen={modals.note}
            onClose={() => {
               setNoteInitialId(null);
               setModals(prev => ({ ...prev, note: false }));
            }}
            initialNoteId={noteInitialId}
            initialType={modals.noteType}
            initialSide={modals.noteSide || 'Sales'}
            readOnly={!permissions.canSave || mobileViewOnly}
         />
         <JournalEntryModal
            isOpen={modals.journal}
            onClose={() => setModals(prev => ({ ...prev, journal: false }))}
         />
         <ContraVoucherModal
            isOpen={modals.contraVoucher}
            onClose={() => setModals(prev => ({ ...prev, contraVoucher: false }))}
         />
         <TdsEntryModal
            isOpen={modals.tdsEntry}
            onClose={() => setModals(prev => ({ ...prev, tdsEntry: false }))}
         />
         <CompanySettingsModal
            isOpen={modals.companySettings}
            onClose={() => setModals(prev => ({ ...prev, companySettings: false }))}
            initialTab={modals.settingsTab}
            initialBillType={modals.settingsBillType}
            onAction={(action) => {
               if (action === 'books') toggleModal('bookMaster', true);
               else if (action === 'automation' && showDevTools()) setModals(prev => ({ ...prev, automationEngine: true }));
               else if (action === 'openingBalance') setModals(prev => ({ ...prev, openingBalance: true }));
               else if (action === 'openingStock') setModals(prev => ({ ...prev, openingStock: true }));
            }}
         />

         <DataRecordsHub
            isOpen={modals.recordsHub}
            onClose={() => setModals(prev => ({ ...prev, recordsHub: false }))}
            initialTab={modals.recordsTab}
         />
         {jsmGstr1Form && (
            <Suspense fallback={null}>
               {jsmGstr1Form === 'Tran_ImportCashBank'
                  ? <JsmImportBankScreen isOpen onClose={() => setJsmGstr1Form(null)} />
                  : jsmGstr1Form === 'Rpt_Tds3_Add_Ackn'
                  ? <JsmTdsAddressScreen isOpen onClose={() => setJsmGstr1Form(null)} />
                  : jsmGstr1Form === 'Rpt_Jsm_Ledger_os_Diff_Check'
                  ? <JsmLedgerOsDiffScreen isOpen onClose={() => setJsmGstr1Form(null)} />
                  : jsmGstr1Form === 'Eway_Billing_Bulk'
                  ? <JsmEwayBulkScreen isOpen onClose={() => setJsmGstr1Form(null)} />
                  : jsmGstr1Form === 'Rpt_Jsm_GSTR2_AllExcel'
                  ? <JsmGstr2Screen isOpen onClose={() => setJsmGstr1Form(null)} />
                  : jsmGstr1Form === 'Rpt_Letter_Pad'
                  ? (
                    <JsmLetterPadScreen
                      isOpen
                      onClose={() => setJsmGstr1Form(null)}
                      companyName={user?.companyName || user?.company?.name || companySettings?.legalName || companyMeta?.name || ''}
                      companyAddress={[companySettings?.address, companySettings?.address2, companySettings?.city].map((s) => String(s || '').trim()).filter(Boolean).join(', ')}
                      companyPhone={companySettings?.phone || ''}
                    />
                  )
                  : <JsmGstr1Screen formName={jsmGstr1Form} isOpen onClose={() => setJsmGstr1Form(null)} onOpenInvoice={onOpenGstr1Invoice} />}
            </Suspense>
         )}
         {jsmReportForm && (
            <Suspense fallback={null}>
               <JsmReport
                  formName={jsmReportForm}
                  isOpen={Boolean(jsmReportForm)}
                  onClose={() => setJsmReportForm(null)}
                  companyName={user?.companyName || user?.company?.name || companySettings?.legalName || companyMeta?.name || ''}
                  companyAddress={[companySettings?.address, companySettings?.address2, companySettings?.city].map((s) => String(s || '').trim()).filter(Boolean).join(', ')}
                  onOpenRow={onOpenJsmReportRow}
                  onOpenLedger={onOpenReportLedger}
               />
            </Suspense>
         )}
         <ReportsHub
            isOpen={modals.reportsHub}
            onClose={() => setModals(prev => ({ ...prev, reportsHub: false, reportsLeafId: null }))}
            initialTab={modals.reportsTab}
            initialLeafId={modals.reportsLeafId}
            popupOnly={Boolean(modals.reportsLeafId)}
            onOpenDoc={async ({ id, type }) => {
               try {
                  if (type === 'purchase') {
                     const found = await resolvePurchaseDoc(purchases, id, '');
                     if (!found) { toast.error('Bill could not be opened'); return; }
                     setPurchaseInitialData(found);
                     toggleModal('purchase', true);
                     setTimeout(() => focusErpWindow('purchase'), 40);
                  } else if (type === 'sales') {
                     const found = await resolveSaleDoc(sales, id, '');
                     if (!found) { toast.error('Bill could not be opened'); return; }
                     setSalesInitialData(found);
                     toggleModal('sales', true);
                     setTimeout(() => focusErpWindow('sales'), 40);
                  }
               } catch {
                  toast.error('Bill could not be opened');
               }
            }}
            onOpenExternal={(node) => {
               const ext = typeof node === 'string' ? node : node?.external;
               setModals(prev => ({ ...prev, reportsHub: false, reportsLeafId: null }));
               if (ext === 'jsmReport') setJsmReportForm(node.jsmForm);
               else if (ext === 'jsmGstr1') setJsmGstr1Form(node.jsmForm);
               else if (ext === 'gstReports') toggleModal('gstReports', true);
               else if (ext === 'gstr1') toggleModal('gstr1', true);
               else if (ext === 'finalReport') {
                  setFinalReportKind(node?.reportKind || 'groupList');
                  setModals((prev) => ({ ...prev, finalReport: true }));
               } else if (ext === 'fasCheck') {
                  setFasCheckKind(node?.reportKind || 'interest');
                  setModals((prev) => ({ ...prev, fasCheck: true }));
               } else if (ext === 'stockLedger') {
                  setStockLedgerKind(node?.reportKind || 'stockMts');
                  setModals((prev) => ({ ...prev, stockLedger: true }));
               } else if (ext) toggleModal(ext, true);
            }}
         />

         <FailedSyncModal isOpen={syncModalOpen} onClose={() => setSyncModalOpen(false)} />
         <ErpWindowDockTray />
         <PwaInstallPrompt />
         {isCaUser ? (
            <ErpKeyboardHintBar className="erp-shell-kbd-fixed" items={APP_KEYBOARD_HINTS} />
         ) : (
            <JsmStatusBar
               className="erp-shell-kbd-fixed"
               code={user?.company?.coCode || companySettings?.codeRef}
               company={user?.companyName || user?.company?.name || companySettings?.legalName || companySettings?.shortName || companyMeta?.name}
               year={companySettings?.financialYear}
               path={companySettings?.coDataPath}
            />
         )}

      </div>
   );
};

export default Dashboard;
