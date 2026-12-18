import { create } from 'zustand';
import useConfigStore from './useConfigStore';
import {
  authApi,
  partiesApi,
  itemsApi,
  salesApi,
  purchasesApi,
  inventoryApi,
  jobsApi,
  accountingApi,
  ledgerApi,
  gstApi,
  tdsApi,
  stage4Api,
  stage3Api,
  utilityApi,
  cuttingBeamApi,
  masterDataApi,
  reportsApi,
  booksApi,
  usersApi,
  visitsApi,
  ordersApi,
  returnsApi,
  notesApi,
  subMastersApi,
  dashboardApi,
} from '../api';
import {
  normalizeParty,
  normalizeItem,
  normalizeSale,
  normalizePurchase,
  normalizeUser,
  normalizeVoucher,
  normalizeInventoryLot
} from '../utils/normalizers';

/** Later party fetches must not overwrite a save that already landed. */
let partiesFetchSeq = 0;
import { cacheEntities, getCachedEntities, generateLocalId, clearOfflineDB, prepareCompanyCache, setActiveCompanyId, patchOfflineCache } from '../utils/offlineDB';
import { saveOffline, saveOfflineUpdate, saveOfflineDelete, newOperationId } from '../utils/syncQueue';
/** One id per create: sent online and, if that fails, with the queued copy, so it is saved once. */
const withOperationId = (d) => (d && typeof d === 'object' && !d.operationId ? { ...d, operationId: newOperationId() } : d);
import {
  enrichSalePayload,
  enrichPurchasePayload,
  linkSalesWithParties,
  linkPurchasesWithParties,
  applySaleToInventory,
  applyPurchaseToInventory,
  isLocalBillId
} from '../utils/offlineBillHelpers';
import { getDefaultBooksForModule } from '../utils/defaultBooks';
import {
  isOffline,
  isNetworkError,
  persistOfflineFlag,
  canSaveOffline,
  handleNetworkFailure
} from '../utils/offlineHelpers';
import { updateOfflineSession } from '../utils/offlineAuth';
import {
  computeOfflineLedgerStatement,
  computeOfflineOutstanding,
  computeOfflineOutstandingFiltered,
  computeOfflineOutstandingFilterOptions,
  computeOfflineTrialBalance,
  computeOfflineProfitLoss,
  computeOfflineGstr1,
  computeOfflineGstr2,
  computeOfflineGstr3b,
  computeOfflineStockReport,
  computeOfflineReportBundle
} from '../utils/offlineReportsEngine';

const mergePending = async (storeName, serverList, normalize) => {
  const pending = (await getCachedEntities(storeName)).filter((r) => r.offlinePending);
  const normalized = (Array.isArray(serverList) ? serverList : []).map(normalize);
  const serverIds = new Set(normalized.map((r) => r.id || r._id));
  const activePending = pending.filter((p) => !serverIds.has(p.id)).map(normalize);
  return [...activePending, ...normalized];
};

const useStore = create((set, get) => ({
  // --- AUTH STATE ---
  user: (() => {
    try {
      const saved = localStorage.getItem('user');
      return saved ? normalizeUser(JSON.parse(saved)) : null;
    } catch {
      return null;
    }
  })(),
  token: localStorage.getItem('token') || null,
  role: (() => {
    const ls = localStorage.getItem('role');
    if (ls === 'super_admin' || ls === 'user') return ls;
    try {
      const saved = JSON.parse(localStorage.getItem('user') || 'null');
      if (saved?.role === 'super_admin' || saved?.role === 'user') return saved.role;
    } catch {
      /* ignore */
    }
    // Token without role still gets ERP access after hydrate
    return localStorage.getItem('token') ? 'user' : null;
  })(),
  plan: null,
  theme: 'light',

  // --- ERP STATE (Fetched from API) ---
  parties: [],
  items: [],
  purchases: [],
  sales: [],
  inventoryLots: [],
  jobWorkEntries: [],
  ledgerEntries: [],
  payments: [],
  receipts: [],
  currentLedgerStatement: null,
  trialBalance: [],
  profitLoss: null,
  outstandingReport: [],
  ledgers: [],
  books: [],
  subMasters: [],
  orders: [],
  returns: [],
  notes: [],
  visits: [],
  vouchers: [],
  companyUsers: [],
  sessionReady: false,
  dashboardSummary: null,
  dashboardLoading: false,
  // FIXED: Per-entity loading states instead of one shared boolean
  loading: false,
  partiesLoading: false,
  itemsLoading: false,
  salesLoading: false,
  purchasesLoading: false,
  inventoryLoading: false,
  error: null,

  // --- AUTH ACTIONS ---
  setAuth: async (data) => {
    const user = normalizeUser(data.user);
    const platformRole = user.role === 'super_admin' ? 'super_admin' : 'user';
    try {
      await prepareCompanyCache(user.companyId);
    } catch (cacheErr) {
      console.warn('[setAuth] prepareCompanyCache skipped:', cacheErr?.message || cacheErr);
      try { setActiveCompanyId(user.companyId); } catch { /* ignore */ }
    }
    // Explicitly set companyId BEFORE any cache hydration
    if (user.companyId) setActiveCompanyId(user.companyId);
    localStorage.setItem('token', data.token);
    localStorage.setItem('role', platformRole);
    localStorage.setItem('user', JSON.stringify({ ...user, role: platformRole }));
    const plan = user.plan;
    persistOfflineFlag(user, plan);
    try {
      useConfigStore.getState().hydrateFromAuth(user, plan);
    } catch { /* config store optional during early boot */ }
    const prevCompanyId = get().user?.companyId;
    const isCompanySwitch = prevCompanyId && user.companyId && String(prevCompanyId) !== String(user.companyId);

    set({ 
      token: data.token, 
      user: { ...user, role: platformRole }, 
      role: platformRole, 
      plan,
      sessionReady: true,
      ...(isCompanySwitch ? {
        sales: [],
        purchases: [],
        parties: [],
        items: [],
        inventoryLots: [],
        books: [],
        orders: [],
        jobs: [],
        returns: [],
        notes: [],
        visits: [],
        vouchers: [],
        ledgers: [],
      } : {})
    });
    queueMicrotask(() => {
      if (isOffline()) {
        get().hydrateFromCache().catch(() => {});
      } else {
        get().refreshAllData().catch((err) => {
          // If online fetch fails, fallback to cached data
          console.warn('[setAuth] refreshAllData failed, falling back to cache:', err?.message);
          get().hydrateFromCache().catch(() => {});
        });
      }
    });
  },

  /** Sync live config bundle into user snapshot (admin changes → user panel) */
  syncActiveConfig: (bundle) => {
    if (!bundle) return;
    const current = get().user;
    if (!current) return;
    // Skip no-op updates — ConfigProvider used to loop forever rewriting the same hash
    if (
      bundle.configHash &&
      current.configHash &&
      bundle.configHash === current.configHash
    ) {
      return;
    }
    const updated = normalizeUser({
      ...current,
      moduleConfig: {
        modules: bundle.modules || {},
        subMenus: bundle.subMenus || {},
        fields: bundle.fields || {}
      },
      configVersion: bundle.bundleVersion,
      configHash: bundle.configHash,
      activeConfig: {
        featureFlags: bundle.featureFlags,
        bills: bundle.bills,
        columns: bundle.columns,
        permissions: bundle.permissions,
        companySettings: bundle.companySettings
      }
    });
    localStorage.setItem('user', JSON.stringify(updated));
    set({ user: updated });
  },

  /** Saved company settings into the cached user too, or the next re-hydrate brings the old ones back. */
  patchUserSettings: (patch) => {
    const user = get().user;
    if (!user || !patch) return;
    const updated = { ...user };
    if (user.companySettings) updated.companySettings = { ...user.companySettings, ...patch };
    if (user.settings) updated.settings = { ...user.settings, ...patch };
    if (user.activeConfig?.companySettings) {
      updated.activeConfig = {
        ...user.activeConfig,
        companySettings: { ...user.activeConfig.companySettings, ...patch },
      };
    }
    localStorage.setItem('user', JSON.stringify(updated));
    set({ user: updated });
  },

  restoreSession: async () => {
    const token = get().token || localStorage.getItem('token');
    if (!token) {
      set({ sessionReady: true });
      return;
    }

    let savedUser = null;
    try {
      savedUser = JSON.parse(localStorage.getItem('user') || 'null');
    } catch {
      savedUser = null;
    }

    const applyLocalSession = () => {
      if (!savedUser) {
        // Stale token without user → still mark ready; platform role defaults to user for ERP
        localStorage.setItem('role', 'user');
        set({ token, role: 'user', sessionReady: true });
        return false;
      }
      const user = normalizeUser(savedUser);
      const platformRole = user.role === 'super_admin' ? 'super_admin' : 'user';
      persistOfflineFlag(user, user.plan);
      if (user.companyId) setActiveCompanyId(user.companyId);
      localStorage.setItem('role', platformRole);
      localStorage.setItem('user', JSON.stringify({ ...user, role: platformRole }));
      set({
        token,
        user: { ...user, role: platformRole },
        role: platformRole,
        plan: user.plan || null,
        sessionReady: true
      });
      return true;
    };

    // Always restore local session first — required for offline refresh after login
    const hasLocal = applyLocalSession();

    // CRITICAL: Ensure companyId is in localStorage BEFORE hydrating from cache
    // Race condition fix: if savedUser has companyId but setActiveCompanyId was missed
    if (hasLocal && savedUser?.companyId) {
      setActiveCompanyId(savedUser.companyId);
    }

    if (isOffline()) {
      if (hasLocal) await get().hydrateFromCache();
      return;
    }

    // Online: refresh profile even when localStorage lost the user object.
    // A token-only session used to skip /auth/me and stay on "User / access".
    try {
      const profile = await authApi.me();
      const user = normalizeUser({
        ...(savedUser || {}),
        ...(profile || {}),
        company: profile?.company || savedUser?.company || null,
        settings: profile?.settings || savedUser?.settings || null,
        plan: profile?.plan || savedUser?.plan || null,
        companyId: profile?.companyId || savedUser?.companyId || null
      });
      if (!user?.email && !user?.companyId && !user?.name) {
        throw new Error('empty profile');
      }
      const platformRole = user.role === 'super_admin' ? 'super_admin' : 'user';
      const stored = { ...user, role: platformRole };
      localStorage.setItem('role', platformRole);
      localStorage.setItem('user', JSON.stringify(stored));
      const plan = stored.plan || savedUser?.plan || null;
      persistOfflineFlag(stored, plan);
      if (stored.companyId) setActiveCompanyId(stored.companyId);
      try {
        useConfigStore.getState().hydrateFromAuth(stored, plan);
      } catch { /* config store optional during early boot */ }
      set({ user: stored, role: platformRole, plan, sessionReady: true });
      if (stored.email) await updateOfflineSession(stored.email, { token, user: stored });
      // App opened again (e.g. next morning): load everything fresh from the cloud, so entries
      // made on another PC or in the browser show here, as after a login.
      queueMicrotask(() => {
        get().refreshAllData?.().catch(() => get().hydrateFromCache().catch(() => {}));
      });
    } catch (err) {
      handleNetworkFailure(err);
      if (isNetworkError(err) && hasLocal) {
        // Server unreachable — fallback to IndexedDB cache
        await get().hydrateFromCache();
      }
      console.warn('[Session] Using cached login — server refresh failed:', err.message);
    }
  },

  logout: async () => {
    await clearOfflineDB();
    persistOfflineFlag(null, null);
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('role');
    localStorage.removeItem('user');
    try {
      useConfigStore.getState().reset();
    } catch { /* ignore */ }
    // FIXED: Clear ALL entity state on logout to prevent data leakage
    set({
      token: null,
      user: null,
      role: null,
      plan: null,
      parties: [],
      items: [],
      purchases: [],
      sales: [],
      inventoryLots: [],
      jobWorkEntries: [],
      ledgers: [],
      payments: [],
      receipts: [],
      orders: [],
      returns: [],
      notes: [],
      visits: [],
      vouchers: [],
      companyUsers: [],
      sessionReady: true
    });
  },

  bootstrapMasters: async () => {
    if (isOffline()) {
      await get().hydrateFromCache();
      return;
    }
    // Paint from cache first so shell feels instant, then refresh masters only.
    try {
      await get().hydrateFromCache();
    } catch {
      /* ignore — online refresh still runs */
    }
    try {
      // Masters first (blocking). Heavy transaction lists load in background.
      await get().refreshAllData({ includeTransactions: false });
    } catch (err) {
      console.warn('[bootstrapMasters] refreshAllData failed, loading from cache:', err?.message);
      await get().hydrateFromCache();
    }
  },

  hydrateFromCache: async () => {
    try {
      const { useLocalApiAsSourceOfTruth } = await import('../utils/desktopMode');
      if (useLocalApiAsSourceOfTruth()) return;
    } catch {
      /* continue */
    }
    try {
      const [
        parties, items, sales, purchases, books, inventory, payments, receipts,
        jobs, orders, returns, notes, visits, ledgers, subMasters
      ] = await Promise.all([
        getCachedEntities('parties'),
        getCachedEntities('items'),
        getCachedEntities('sales'),
        getCachedEntities('purchases'),
        getCachedEntities('books'),
        getCachedEntities('inventory'),
        getCachedEntities('payments'),
        getCachedEntities('receipts'),
        getCachedEntities('jobs'),
        getCachedEntities('orders'),
        getCachedEntities('returns'),
        getCachedEntities('notes'),
        getCachedEntities('visits'),
        getCachedEntities('ledgers'),
        getCachedEntities('subMasters')
      ]);
      const partyList = parties.map(normalizeParty);
      const itemList = items.map(normalizeItem);
      const voucherList = [
        ...payments.map(normalizeVoucher),
        ...receipts.map(normalizeVoucher)
      ];
      set({
        parties: partyList,
        items: itemList,
        sales: linkSalesWithParties(sales.map(normalizeSale), partyList),
        purchases: linkPurchasesWithParties(purchases.map(normalizePurchase), partyList),
        books: books.filter((b) => !b.offlinePending),
        inventoryLots: inventory.map(normalizeInventoryLot),
        payments: payments.map(normalizeVoucher),
        receipts: receipts.map(normalizeVoucher),
        vouchers: voucherList,
        jobWorkEntries: jobs,
        orders,
        returns,
        notes,
        visits,
        ledgers,
        subMasters
      });
    } catch (err) {
      console.warn('[Offline] hydrateFromCache failed:', err.message);
    }
  },

  refreshAllData: async (opts = {}) => {
    const includeTransactions = opts.includeTransactions !== false;
    const {
      fetchParties, fetchItems, fetchSales, fetchPurchases, fetchInventory,
      fetchJobs, fetchOrders, fetchReturns, fetchNotes, fetchVisits, fetchVouchers, fetchBooks,
      fetchLedgers
    } = get();

    // Wave 1 — masters needed to open bills / menus quickly
    const wave1 = await Promise.allSettled([
      fetchParties(),
      fetchItems(),
      fetchBooks(),
      fetchLedgers(),
    ]);

    const runWave2 = async () => {
      const wave2 = await Promise.allSettled([
        fetchSales(),
        fetchPurchases(),
        fetchInventory(),
        fetchJobs(),
        fetchOrders(),
        fetchReturns(),
        fetchNotes(),
        fetchVisits(),
        fetchVouchers(),
      ]);
      const failed2 = wave2.filter((r) => r.status === 'rejected');
      if (failed2.length > 0) {
        console.warn(`[Refresh] ${failed2.length} transaction fetches failed:`, failed2.map((f) => f.reason?.message));
      }
      return wave2;
    };

    const failed1 = wave1.filter((r) => r.status === 'rejected');
    if (failed1.length > 0) {
      console.warn(`[Refresh] ${failed1.length} master fetches failed:`, failed1.map((f) => f.reason?.message));
    }

    if (!includeTransactions) {
      // Let UI paint masters, then warm transaction caches without blocking login.
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          setTimeout(() => { runWave2().catch(() => {}); }, 120);
        });
      } else {
        setTimeout(() => { runWave2().catch(() => {}); }, 120);
      }
      return;
    }

    await new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => setTimeout(resolve, 0));
      } else {
        setTimeout(resolve, 0);
      }
    });
    await runWave2();
  },

  // --- MASTER ACTIONS ---
  fetchParties: async () => {
    const seq = ++partiesFetchSeq;
    const existing = get().parties;
    if (existing && existing.length > 0) {
      set({ partiesLoading: false });
    } else {
      const cached = (await getCachedEntities('parties')).map(normalizeParty);
      if (cached.length > 0 && seq === partiesFetchSeq) {
        set({ parties: cached, partiesLoading: false });
      } else {
        set({ partiesLoading: true });
      }
    }
    if (isOffline()) {
      return get().parties;
    }
    try {
      const _parties = await partiesApi.listRaw();
      const res = { data: { data: _parties } };
      const raw = res.data.data || res.data || [];
      const parties = (Array.isArray(raw) ? raw : []).map(normalizeParty);
      if (seq !== partiesFetchSeq) return parties;
      await cacheEntities('parties', parties);
      set({ parties, partiesLoading: false });
      return parties;
    } catch (err) {
      if (seq !== partiesFetchSeq) return [];
      if (isNetworkError(err)) {
        const cached = (await getCachedEntities('parties')).map(normalizeParty);
        set({ parties: cached, partiesLoading: false });
      } else {
        set({ error: err.message, partiesLoading: false });
      }
      return [];
    }
  },

  addParty: async (partyData) => {
    partyData = withOperationId(partyData);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const localParty = normalizeParty({ ...partyData, _id: localId, id: localId, offlinePending: true });
      await saveOffline('parties', { ...partyData, _id: localId, id: localId });
      set((state) => ({ parties: [...state.parties, localParty] }));
      return localParty;
    };

    if (isOffline() && canSaveOffline(get)) {
      return saveLocal();
    }
    if (isOffline()) {
      throw new Error('Please log in while online first, then you can work offline.');
    }
    try {
      const _party = await partiesApi.create(partyData);
      const res = { data: { data: _party } };
      const newParty = normalizeParty(res.data.data || res.data);
      set((state) => ({ parties: [...state.parties, newParty] }));
      return newParty;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  updateParty: async (id, partyData) => {
    const applyLocal = async () => {
      const updated = normalizeParty({ ...partyData, _id: id, id, offlinePending: true });
      await saveOfflineUpdate('parties', id, { ...partyData, _id: id, id });
      set((state) => ({
        parties: state.parties.map((p) => (String(p._id) === String(id) ? updated : p))
      }));
      return updated;
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _party = await partiesApi.update(id, partyData);
      const res = { data: { data: _party } };
      const updatedParty = normalizeParty(res.data.data || res.data);
      if ((!updatedParty.banks || !updatedParty.banks.length) && Array.isArray(partyData.banks) && partyData.banks.length) {
        updatedParty.banks = partyData.banks;
      }
      set((state) => ({
        parties: state.parties.map((p) => (String(p._id) === String(id) ? updatedParty : p))
      }));
      return updatedParty;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  deleteParty: async (id) => {
    const applyLocal = async () => {
      await saveOfflineDelete('parties', id);
      set((state) => ({
        parties: state.parties.filter((p) => p._id !== id && p.id !== id)
      }));
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      await partiesApi.remove(id);
      set((state) => ({
        parties: state.parties.filter((p) => p._id !== id)
      }));
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  searchParties: async (query) => {
    if (isOffline()) {
      const q = (query || '').toLowerCase();
      const list = get().parties.length
        ? get().parties
        : (await getCachedEntities('parties')).map(normalizeParty);
      return list.filter(
        (p) =>
          (p.name || '').toLowerCase().includes(q) ||
          (p.code || '').toLowerCase().includes(q)
      );
    }
    try {
      const _sp = await partiesApi.search(query);
      const res = { data: { data: _sp } };
      const results = res.data.data || res.data || [];
      return (Array.isArray(results) ? results : []).map(normalizeParty);
    } catch (err) {
      console.error('Search failed:', err);
      return [];
    }
  },

  fetchItems: async () => {
    const existing = get().items;
    if (existing && existing.length > 0) {
      // In-memory instant paint
    } else {
      const cached = (await getCachedEntities('items')).map(normalizeItem);
      if (cached.length > 0) {
        set({ items: cached });
      } else {
        set({ loading: true });
      }
    }
    if (isOffline()) {
      return;
    }
    try {
      const _items = await itemsApi.listRaw();
      const res = { data: { data: _items } };
      const raw = res.data.data || res.data || [];
      const items = (Array.isArray(raw) ? raw : []).map(normalizeItem);
      await cacheEntities('items', items);
      set({ items, loading: false });
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = (await getCachedEntities('items')).map(normalizeItem);
        set({ items: cached, loading: false });
      } else {
        set({ error: err.message, loading: false });
      }
    }
  },

  addItem: async (itemData) => {
    itemData = withOperationId(itemData);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const localItem = normalizeItem({ ...itemData, _id: localId, id: localId, offlinePending: true });
      await saveOffline('items', { ...itemData, _id: localId, id: localId });
      set((state) => ({ items: [...state.items, localItem] }));
      return localItem;
    };

    if (isOffline() && canSaveOffline(get)) {
      return saveLocal();
    }
    if (isOffline()) {
      throw new Error('Please log in while online first, then you can work offline.');
    }
    try {
      const _item = await itemsApi.create(itemData);
      const res = { data: { data: _item } };
      const newItem = normalizeItem(res.data.data || res.data);
      set((state) => ({ items: [...state.items, newItem] }));
      return newItem;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  updateItem: async (id, itemData) => {
    const applyLocal = async () => {
      const updated = normalizeItem({ ...itemData, _id: id, id, offlinePending: true });
      await saveOfflineUpdate('items', id, { ...itemData, _id: id, id });
      set((state) => ({
        items: state.items.map((i) => (String(i._id) === String(id) ? updated : i))
      }));
      return updated;
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _item = await itemsApi.update(id, itemData);
      const res = { data: { data: _item } };
      const updatedItem = normalizeItem(res.data.data || res.data);
      set((state) => ({
        items: state.items.map((i) => (i._id === id ? updatedItem : i))
      }));
      return updatedItem;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  deleteItem: async (id) => {
    const applyLocal = async () => {
      await saveOfflineDelete('items', id);
      set((state) => ({
        items: state.items.filter((i) => i._id !== id && i.id !== id)
      }));
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      await itemsApi.remove(id);
      set((state) => ({
        items: state.items.filter((i) => i._id !== id)
      }));
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  searchItems: async (query) => {
    if (isOffline()) {
      const q = (query || '').toLowerCase();
      const list = get().items.length
        ? get().items
        : (await getCachedEntities('items')).map(normalizeItem);
      return list.filter(
        (i) =>
          (i.name || '').toLowerCase().includes(q) ||
          (i.code || '').toLowerCase().includes(q)
      );
    }
    try {
      const _si = await itemsApi.search(query);
      const res = { data: { data: _si } };
      const results = res.data.data || res.data || [];
      return (Array.isArray(results) ? results : []).map(normalizeItem);
    } catch (err) {
      console.error('Search failed:', err);
      return [];
    }
  },

  // --- PURCHASE ACTIONS ---
  fetchPurchases: async (params = {}) => {
    const linkPurchases = async (list) => {
      const partyList = get().parties.length
        ? get().parties
        : (await getCachedEntities('parties')).map(normalizeParty);
      return linkPurchasesWithParties(list, partyList);
    };
    const existing = get().purchases;
    if (existing && existing.length > 0) {
      // In-memory instant paint
    } else {
      const cached = await linkPurchases((await getCachedEntities('purchases')).map(normalizePurchase));
      if (cached.length > 0) {
        set({ purchases: cached, purchasesLoading: false });
      } else {
        set({ purchasesLoading: true });
      }
    }
    if (isOffline()) {
      return;
    }
    try {
      const queryParams = new URLSearchParams(params).toString();
      const _purchases = await purchasesApi.listRaw(Object.fromEntries(new URLSearchParams(queryParams || '')));
      const res = { data: { data: _purchases } };
      const raw = res.data.data?.purchases || res.data.data || res.data || [];
      const purchases = await linkPurchases(await mergePending('purchases', raw, normalizePurchase));
      await cacheEntities('purchases', purchases.filter((p) => !p.offlinePending));
      set({ purchases, purchasesLoading: false });
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await linkPurchases((await getCachedEntities('purchases')).map(normalizePurchase));
        set({ purchases: cached, purchasesLoading: false });
      } else {
        set({ error: err.message, purchasesLoading: false });
      }
    }
  },

  addPurchase: async (purchaseData) => {
    purchaseData = withOperationId(purchaseData);
    const enriched = enrichPurchasePayload(purchaseData, get());
    const applyInventory = (state) => {
      const lots = applyPurchaseToInventory(state.inventoryLots, enriched.items, state.items);
      cacheEntities('inventory', lots).catch(() => {});
      return lots;
    };
    const saveLocal = async () => {
      const localId = generateLocalId();
      const invoiceNo = enriched.invoiceNo === 'AUTO' ? `OFF-PUR-${Date.now()}` : enriched.invoiceNo;
      const localPurchase = normalizePurchase({
        ...enriched,
        _id: localId,
        id: localId,
        invoiceNo,
        offlinePending: true,
        date: enriched.date || new Date().toISOString().split('T')[0]
      });
      await saveOffline('purchases', { ...enriched, invoiceNo, _id: localId, id: localId });
      set((state) => ({
        purchases: [localPurchase, ...state.purchases],
        inventoryLots: applyInventory(state)
      }));
      return localPurchase;
    };

    if (isOffline() && canSaveOffline(get)) {
      return saveLocal();
    }
    if (isOffline()) {
      throw new Error('Please log in while online first, then you can work offline.');
    }
    try {
      const _purchase = await purchasesApi.create(enriched);
      const res = { data: { data: _purchase } };
      const newPurchase = normalizePurchase(res.data.data || res.data);
      set((state) => ({ purchases: [newPurchase, ...state.purchases] }));
      get().fetchInventory();
      return newPurchase;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  deletePurchase: async (id) => {
    const applyLocal = async () => {
      await saveOfflineDelete('purchases', id);
      set((state) => ({
        purchases: state.purchases.filter((p) => p._id !== id && p.id !== id)
      }));
      return { status: 'cancelled' };
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _delP = await purchasesApi.remove(id);
      const res = { data: { data: _delP } };
      const result = res.data.data;
      if (result?.status === 'cancelled' || result?._id) {
        set(state => ({
          purchases: state.purchases.map(p => (p._id === id || p.id === id ? normalizePurchase(result) : p))
        }));
      } else {
        set(state => ({ purchases: state.purchases.filter(p => p._id !== id && p.id !== id) }));
      }
      return result;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  updatePurchase: async (id, purchaseData) => {
    const enriched = enrichPurchasePayload(purchaseData, get());
    const applyLocal = async () => {
      const updated = normalizePurchase({
        ...enriched,
        _id: id,
        id,
        offlinePending: true
      });
      if (isLocalBillId(id)) {
        await saveOfflineUpdate('purchases', id, { ...enriched, _id: id, id });
      } else {
        await patchOfflineCache('purchases', id, { ...enriched, offlineLocalEdit: true });
      }
      set((state) => ({
        purchases: state.purchases.map((p) => (p._id === id || p.id === id ? updated : p))
      }));
      return updated;
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _upP = await purchasesApi.update(id, enriched);
      const res = { data: { data: _upP } };
      const updated = normalizePurchase(res.data.data || res.data);
      set((state) => ({
        purchases: state.purchases.map((p) => (p._id === id || p.id === id ? updated : p))
      }));
      get().fetchInventory();
      return updated;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  updatePurchaseStatus: async (id, status) => {
    const applyLocal = async () => {
      const existing = get().purchases.find((p) => p._id === id || p.id === id);
      const updated = normalizePurchase({ ...existing, status, offlinePending: true });
      await saveOfflineUpdate('purchases', id, { status });
      set(state => ({
        purchases: state.purchases.map(p => (p._id === id || p.id === id ? updated : p))
      }));
      return updated;
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _stP = await purchasesApi.updateStatus(id, status);
      const res = { data: { data: _stP } };
      const updated = normalizePurchase(res.data.data);
      set(state => ({
        purchases: state.purchases.map(p => (p._id === id || p.id === id ? updated : p))
      }));
      return updated;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  createOpeningStock: async (data) => {
    const _op = await inventoryApi.openingStock(data);
    const res = { data: { data: _op } };
    get().fetchInventory();
    return res.data.data;
  },

  // --- SALES ACTIONS ---
  fetchSales: async () => {
    const linkSales = async (list) => {
      const partyList = get().parties.length
        ? get().parties
        : (await getCachedEntities('parties')).map(normalizeParty);
      return linkSalesWithParties(list, partyList);
    };
    const existing = get().sales;
    if (existing && existing.length > 0) {
      // In-memory instant paint
    } else {
      const cached = await linkSales((await getCachedEntities('sales')).map(normalizeSale));
      if (cached.length > 0) {
        set({ sales: cached, loading: false });
      } else {
        set({ loading: true });
      }
    }
    if (isOffline()) {
      return;
    }
    try {
      const _sales = await salesApi.listRaw();
      const res = { data: { data: _sales } };
      const raw = res.data.data?.sales || res.data.data || res.data || [];
      const sales = await linkSales(await mergePending('sales', raw, normalizeSale));
      await cacheEntities('sales', sales.filter((s) => !s.offlinePending));
      set({ sales, loading: false });
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await linkSales((await getCachedEntities('sales')).map(normalizeSale));
        set({ sales: cached, loading: false });
      } else {
        set({ error: err.message, loading: false });
      }
    }
  },

  addSale: async (saleData) => {
    saleData = withOperationId(saleData);
    const enriched = enrichSalePayload(saleData, get());
    const applyInventory = (state) => {
      const lots = applySaleToInventory(state.inventoryLots, enriched.items);
      cacheEntities('inventory', lots).catch(() => {});
      return lots;
    };
    const saveLocal = async () => {
      const localId = generateLocalId();
      const invoiceNo = enriched.invoiceNo === 'AUTO' ? `OFF-INV-${Date.now()}` : enriched.invoiceNo;
      const localSale = normalizeSale({
        ...enriched,
        _id: localId,
        id: localId,
        invoiceNo,
        offlinePending: true,
        date: enriched.date || new Date().toISOString().split('T')[0]
      });
      await saveOffline('sales', { ...enriched, invoiceNo, _id: localId, id: localId });
      set((state) => ({
        sales: [localSale, ...state.sales],
        inventoryLots: applyInventory(state)
      }));
      return localSale;
    };

    if (isOffline() && canSaveOffline(get)) {
      return saveLocal();
    }
    if (isOffline()) {
      throw new Error('Please log in while online first, then you can work offline.');
    }
    try {
      const _sale = await salesApi.create(enriched);
      const res = { data: { data: _sale } };
      const newSale = normalizeSale(res.data.data || res.data);
      set((state) => ({ sales: [newSale, ...state.sales] }));
      get().fetchInventory();
      return newSale;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  deleteSale: async (id) => {
    const applyLocal = async () => {
      await saveOfflineDelete('sales', id);
      set((state) => ({
        sales: state.sales.filter((s) => s._id !== id && s.id !== id)
      }));
      return { status: 'cancelled' };
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _delS = await salesApi.remove(id);
      const res = { data: { data: _delS } };
      const result = res.data.data;
      if (result?.status === 'cancelled' || result?._id) {
        set(state => ({
          sales: state.sales.map(s => (s._id === id || s.id === id ? normalizeSale(result) : s))
        }));
      } else {
        set(state => ({ sales: state.sales.filter(s => s._id !== id && s.id !== id) }));
      }
      return result;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  updateSale: async (id, saleData) => {
    const enriched = enrichSalePayload(saleData, get());
    const applyLocal = async () => {
      const updated = normalizeSale({
        ...enriched,
        _id: id,
        id,
        offlinePending: true
      });
      if (isLocalBillId(id)) {
        await saveOfflineUpdate('sales', id, { ...enriched, _id: id, id });
      } else {
        await patchOfflineCache('sales', id, { ...enriched, offlineLocalEdit: true });
      }
      set((state) => ({
        sales: state.sales.map((s) => (s._id === id || s.id === id ? updated : s))
      }));
      return updated;
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _upS = await salesApi.update(id, enriched);
      const res = { data: { data: _upS } };
      const updated = normalizeSale(res.data.data || res.data);
      set((state) => ({
        sales: state.sales.map((s) => (s._id === id || s.id === id ? updated : s))
      }));
      get().fetchInventory();
      return updated;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  updateSaleStatus: async (id, status) => {
    const applyLocal = async () => {
      const existing = get().sales.find((s) => s._id === id || s.id === id);
      const updated = normalizeSale({ ...existing, status, offlinePending: true });
      await saveOfflineUpdate('sales', id, { status });
      set(state => ({
        sales: state.sales.map(s => (s._id === id || s.id === id ? updated : s))
      }));
      return updated;
    };
    if (isOffline() && canSaveOffline(get)) return applyLocal();
    try {
      const _stS = await salesApi.updateStatus(id, status);
      const res = { data: { data: _stS } };
      const updated = normalizeSale(res.data.data);
      set(state => ({
        sales: state.sales.map(s => (s._id === id || s.id === id ? updated : s))
      }));
      return updated;
    } catch (err) {
      if (isNetworkError(err) && canSaveOffline(get)) return applyLocal();
      throw err;
    }
  },

  fetchGstr1: async (startDate, endDate) => {
    const runOffline = async () => {
      return computeOfflineGstr1(startDate, endDate, get());
    };
    if (isOffline()) return runOffline();
    try {
      const _g1 = await gstApi.gstr1({ startDate: startDate || '', endDate: endDate || '' });
      const res = { data: { data: _g1 } };
      return res.data.data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      throw err;
    }
  },

  fetchGstr2: async (startDate, endDate) => {
    const runOffline = async () => {
      return computeOfflineGstr2(startDate, endDate, get());
    };
    if (isOffline()) return runOffline();
    try {
      const _g2 = await gstApi.gstr2({ startDate: startDate || '', endDate: endDate || '' });
      const res = { data: { data: _g2 } };
      return res.data.data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      throw err;
    }
  },

  fetchCADashboard: async (startDate, endDate) => {
    const _ca = await gstApi.caDashboard({ startDate: startDate || '', endDate: endDate || '' });
    const res = { data: { data: _ca } };
    return res.data.data;
  },

  caDashboard: null,
  caDashboardLoading: false,

  // --- INVENTORY ---
  fetchInventory: async () => {
    const existing = get().inventoryLots;
    if (existing && existing.length > 0) {
      // In-memory instant paint
    } else {
      const cached = (await getCachedEntities('inventory')).map(normalizeInventoryLot);
      if (cached.length > 0) {
        set({ inventoryLots: cached, loading: false });
      } else {
        set({ loading: true });
      }
    }
    if (isOffline()) {
      return get().inventoryLots;
    }
    try {
      const _inv = await inventoryApi.list();
      const res = { data: { data: _inv } };
      const lots = (res.data.data || res.data || []).map(normalizeInventoryLot);
      await cacheEntities('inventory', lots);
      set({ inventoryLots: lots, loading: false });
      return lots;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = (await getCachedEntities('inventory')).map(normalizeInventoryLot);
        set({ inventoryLots: cached, loading: false });
        return cached;
      }
      set({ error: err.message, loading: false });
      return [];
    }
  },

  // --- JOB WORK ---
  fetchJobs: async () => {
    set({ loading: true });
    if (isOffline()) {
      const cached = await getCachedEntities('jobs');
      set({ jobWorkEntries: cached, loading: false });
      return cached;
    }
    try {
      const _jobs = await jobsApi.list();
      const res = { data: { data: _jobs } };
      const data = res.data.data || res.data || [];
      const list = Array.isArray(data) ? data : [];
      await cacheEntities('jobs', list);
      set({ jobWorkEntries: list, loading: false });
      return list;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getCachedEntities('jobs');
        set({ jobWorkEntries: cached, loading: false });
        return cached;
      }
      set({ error: err.message, loading: false });
      return [];
    }
  },

  issueToMill: async (issueData, { skipRefetch = false } = {}) => {
    issueData = withOperationId(issueData);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const jobCardNo = issueData.jobCardNo || `JC-OFF-${Date.now().toString().slice(-6)}`;
      const localJob = {
        ...issueData,
        _id: localId,
        id: localId,
        jobCardNo,
        issueDate: issueData.issueDate || new Date().toISOString().split('T')[0],
        status: 'Issued',
        offlinePending: true,
      };
      await saveOffline('jobs', localJob);
      set((state) => {
        const nextJobs = [localJob, ...state.jobWorkEntries];
        const nextLots = (state.inventoryLots || []).map((l) => {
          if (String(l._id || l.id) === String(issueData.lotId)) {
            const bal = Number(l.balanceQty ?? l.qty ?? 0);
            const deduct = Number(issueData.issueQty || issueData.meters || issueData.taka || 0);
            const newBal = Math.max(0, bal - deduct);
            return { ...l, balanceQty: newBal, qty: newBal };
          }
          return l;
        });
        cacheEntities('inventory', nextLots).catch(() => {});
        return {
          jobWorkEntries: nextJobs,
          inventoryLots: nextLots,
        };
      });
      return localJob;
    };

    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _ji = await jobsApi.issue(issueData);
      if (!skipRefetch) {
        await get().fetchJobs();
      }
      return _ji;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  receiveFromMill: async (receiveData, { skipRefetch = false } = {}) => {
    receiveData = withOperationId(receiveData);
    const saveLocal = async () => {
      const targetId = receiveData.jobId || receiveData._id || receiveData.id;
      const localId = targetId || generateLocalId();
      const updatedJob = {
        ...receiveData,
        _id: localId,
        id: localId,
        status: 'Received',
        receivedDate: receiveData.receivedDate || new Date().toISOString().split('T')[0],
        offlinePending: true,
      };
      await saveOffline('jobs', updatedJob, 'create', { endpoint: '/jobs/receive', queuePayload: receiveData });
      set((state) => ({
        jobWorkEntries: state.jobWorkEntries.map((j) =>
          String(j._id || j.id) === String(targetId) ? { ...j, ...updatedJob } : j
        ),
      }));
      return updatedJob;
    };

    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _jr = await jobsApi.receive(receiveData);
      const res = { data: { data: _jr } };
      if (!skipRefetch) {
        await get().fetchJobs();
        await get().fetchInventory();
      }
      return res.data.data;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  updateJobIssue: async (jobId, issueData, { skipRefetch = false } = {}) => {
    const _ji = await jobsApi.updateIssue(jobId, issueData);
    const res = { data: { data: _ji } };
    if (!skipRefetch) {
      await get().fetchJobs();
      await get().fetchInventory();
    }
    return res.data.data;
  },

  updateJobReceive: async (receiveData, { skipRefetch = false } = {}) => {
    const saveLocal = async () => {
      const targetId = receiveData.jobId || receiveData._id || receiveData.id;
      const updatedJob = {
        ...receiveData,
        offlinePending: true,
      };
      await saveOfflineUpdate('jobs', targetId, updatedJob);
      set((state) => ({
        jobWorkEntries: state.jobWorkEntries.map((j) =>
          String(j._id || j.id) === String(targetId) ? { ...j, ...updatedJob } : j
        ),
      }));
      return updatedJob;
    };

    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _jr = await jobsApi.updateReceive(receiveData);
      const res = { data: { data: _jr } };
      if (!skipRefetch) {
        await get().fetchJobs();
        await get().fetchInventory();
      }
      return res.data.data;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  updateJobProcess: async (jobId, status) => {
    const saveLocal = async () => {
      await saveOfflineUpdate('jobs', jobId, { status });
      set((state) => ({
        jobWorkEntries: state.jobWorkEntries.map((j) =>
          String(j._id || j.id) === String(jobId) ? { ...j, status, offlinePending: true } : j
        ),
      }));
      return { _id: jobId, status };
    };

    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _jp = await jobsApi.process({ jobId, status });
      const res = { data: { data: _jp } };
      const updated = res.data.data;
      set((state) => ({
        jobWorkEntries: state.jobWorkEntries.map((j) =>
          (j._id || j.id) === jobId ? { ...j, ...updated } : j
        )
      }));
      return updated;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  reverseJobReceive: async (jobId) => {
    const saveLocal = async () => {
      set((state) => ({
        jobWorkEntries: state.jobWorkEntries.map((j) =>
          (j._id || j.id) === jobId ? { ...j, status: 'Issued', offlinePending: true } : j
        ),
      }));
      return { _id: jobId, status: 'Issued' };
    };

    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _jr = await jobsApi.reverseReceive({ jobId });
      const res = { data: { data: _jr } };
      const updated = res.data.data;
      set((state) => ({
        jobWorkEntries: state.jobWorkEntries.map((j) =>
          j._id === jobId ? { ...j, ...updated } : j
        )
      }));
      await get().fetchInventory();
      return updated;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  // --- ACCOUNTING ---
  fetchLedger: async (partyId) => {
    set({ loading: true });
    const runOffline = async () => {
      const res = await computeOfflineLedgerStatement({
        ledgerId: partyId,
        state: get(),
      });
      set({ ledgerEntries: res.statement || [], loading: false });
      return res.statement || [];
    };

    if (isOffline()) {
      return runOffline();
    }
    try {
      const _pl = await ledgerApi.partyLedger(partyId);
      const res = { data: { data: _pl } };
      set({ ledgerEntries: res.data.data || res.data, loading: false });
      return res.data.data || res.data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) {
        return runOffline();
      }
      set({ error: err.message, loading: false });
      return [];
    }
  },

  fetchLedgers: async (group = '', search = '') => {
    const loadCached = async () => {
      const cached = await getCachedEntities('ledgers');
      if (cached && cached.length) set({ ledgers: cached });
      return cached;
    };
    const existing = get().ledgers;
    if (existing && existing.length > 0) {
      // In-memory instant paint
    } else {
      await loadCached();
    }
    if (isOffline()) {
      return loadCached();
    }
    try {
      const _ledgers = await accountingApi.listLedgers({ group, search });
      const res = { data: { data: _ledgers } };
      const data = res.data.data || [];
      await cacheEntities('ledgers', data);
      set({ ledgers: data });
      return data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) {
        return loadCached();
      }
      console.error('Fetch ledgers failed:', err);
      return [];
    }
  },

  addLedger: async (ledgerData) => {
    ledgerData = withOperationId(ledgerData);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const localLedger = {
        ...ledgerData,
        _id: localId,
        id: localId,
        offlinePending: true,
      };
      await saveOffline('ledgers', localLedger);
      set((state) => ({ ledgers: [...state.ledgers, localLedger] }));
      return localLedger;
    };

    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _cl = await accountingApi.createLedger({
        ...ledgerData,
        companyId: get().user?.companyId
      });
      const res = { data: { data: _cl } };
      const newLedger = res.data.data;
      set(state => ({ ledgers: [...state.ledgers, newLedger] }));
      return newLedger;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  addPayment: async (data) => {
    data = withOperationId(data);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const voucherNo = `OFF-PV-${Date.now().toString().slice(-6)}`;
      const localVoucher = normalizeVoucher({
        ...data,
        _id: localId,
        id: localId,
        type: 'Payment',
        voucherNo,
        offlinePending: true,
        date: data.date || new Date().toISOString().split('T')[0]
      });
      await saveOffline('payments', { ...data, _id: localId, id: localId, type: 'Payment' });
      // Apply payment to purchases if againstInvoices is provided
      const against = Array.isArray(data.againstInvoices) ? data.againstInvoices : [];
      let updatedPurchases = get().purchases;
      if (against.length > 0) {
        updatedPurchases = (get().purchases || []).map((pur) => {
          const matched = against.find((a) => String(a.invoiceId) === String(pur._id || pur.id) || String(a.billNo) === String(pur.invoiceNo || pur.suppBillNo));
          if (matched) {
            const adj = Number(matched.adjustedAmount || matched.paidAmt || matched.amount || 0);
            const currentPaid = Number(pur.paidAmount || 0);
            return { ...pur, paidAmount: currentPaid + adj };
          }
          return pur;
        });
        cacheEntities('purchases', updatedPurchases.filter((p) => !p.offlinePending)).catch(() => {});
      }
      set((state) => ({
        payments: [localVoucher, ...state.payments],
        vouchers: [localVoucher, ...state.vouchers],
        purchases: updatedPurchases,
        loading: false
      }));
      return { voucher: localVoucher, discountNotes: [] };
    };

    set({ loading: true });
    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const env = await accountingApi.payments({
        ...data,
        companyId: get().user?.companyId
      });
      const newVoucher = normalizeVoucher(env.data);
      const discountNotes = env.raw?.discountNotes || [];
      set(state => ({ 
        payments: [newVoucher, ...state.payments],
        vouchers: [newVoucher, ...state.vouchers],
        loading: false 
      }));
      get().fetchVouchers();
      get().fetchSales();
      get().fetchPurchases();
      return { voucher: newVoucher, discountNotes };
    } catch (err) {
      set({ loading: false });
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  addReceipt: async (data) => {
    data = withOperationId(data);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const voucherNo = `OFF-RV-${Date.now().toString().slice(-6)}`;
      const localVoucher = normalizeVoucher({
        ...data,
        _id: localId,
        id: localId,
        type: 'Receipt',
        voucherNo,
        offlinePending: true,
        date: data.date || new Date().toISOString().split('T')[0]
      });
      await saveOffline('receipts', { ...data, _id: localId, id: localId, type: 'Receipt' });
      // Apply receipt to sales if againstInvoices is provided
      const against = Array.isArray(data.againstInvoices) ? data.againstInvoices : [];
      let updatedSales = get().sales;
      if (against.length > 0) {
        updatedSales = (get().sales || []).map((sale) => {
          const matched = against.find((a) => String(a.invoiceId) === String(sale._id || sale.id) || String(a.billNo) === String(sale.invoiceNo));
          if (matched) {
            const adj = Number(matched.adjustedAmount || matched.paidAmt || matched.amount || 0);
            const currentPaid = Number(sale.paidAmount || 0);
            return { ...sale, paidAmount: currentPaid + adj };
          }
          return sale;
        });
        cacheEntities('sales', updatedSales.filter((s) => !s.offlinePending)).catch(() => {});
      }
      set((state) => ({
        receipts: [localVoucher, ...state.receipts],
        vouchers: [localVoucher, ...state.vouchers],
        sales: updatedSales,
        loading: false
      }));
      return { voucher: localVoucher, discountNotes: [] };
    };

    set({ loading: true });
    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const env = await accountingApi.receipts({
        ...data,
        companyId: get().user?.companyId
      });
      const newVoucher = normalizeVoucher(env.data);
      const discountNotes = env.raw?.discountNotes || [];
      set(state => ({ 
        receipts: [newVoucher, ...state.receipts],
        vouchers: [newVoucher, ...state.vouchers],
        loading: false 
      }));
      get().fetchVouchers();
      get().fetchSales();
      get().fetchPurchases();
      return { voucher: newVoucher, discountNotes };
    } catch (err) {
      set({ loading: false });
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  /** Edit posted payment/receipt — backend reverses the old impact and re-posts atomically */
  updateVoucher: async (id, data) => {
    const saveLocal = async () => {
      const updated = normalizeVoucher({ ...data, _id: id, id, offlinePending: true });
      await saveOfflineUpdate('payments', id, updated);
      set((state) => ({
        vouchers: state.vouchers.map((v) => ((v._id || v.id) === id ? updated : v)),
        payments: state.payments.map((v) => ((v._id || v.id) === id ? updated : v)),
        receipts: state.receipts.map((v) => ((v._id || v.id) === id ? updated : v)),
        loading: false,
      }));
      return { voucher: updated, discountNotes: [] };
    };

    set({ loading: true });
    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const env = await accountingApi.updateVoucher(id, data);
      const updated = normalizeVoucher(env.data);
      const discountNotes = env.raw?.discountNotes || [];
      set((state) => ({
        vouchers: state.vouchers.map((v) => ((v._id || v.id) === id ? updated : v)),
        payments: state.payments.map((v) => ((v._id || v.id) === id ? updated : v)),
        receipts: state.receipts.map((v) => ((v._id || v.id) === id ? updated : v)),
        loading: false,
      }));
      get().fetchVouchers();
      get().fetchSales();
      get().fetchPurchases();
      return { voucher: updated, discountNotes };
    } catch (err) {
      set({ loading: false });
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  /** Reverse posted payment/receipt — ledger + bill paidAmount rolled back */
  reverseVoucher: async (id, reason = '') => {
    const saveLocal = async () => {
      set((state) => ({
        vouchers: state.vouchers.map((v) =>
          (v._id || v.id) === id ? { ...v, status: 'Reversed', reverseReason: reason, offlinePending: true } : v
        ),
        payments: state.payments.map((v) =>
          (v._id || v.id) === id ? { ...v, status: 'Reversed', reverseReason: reason, offlinePending: true } : v
        ),
        receipts: state.receipts.map((v) =>
          (v._id || v.id) === id ? { ...v, status: 'Reversed', reverseReason: reason, offlinePending: true } : v
        ),
        loading: false,
      }));
      await saveOfflineDelete('payments', id);
      return { _id: id, status: 'Reversed' };
    };

    set({ loading: true });
    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const data = await accountingApi.reverseVoucher(id, { reason });
      const reversed = normalizeVoucher(data);
      set((state) => ({
        vouchers: state.vouchers.map((v) => ((v._id || v.id) === id ? reversed : v)),
        payments: state.payments.map((v) => ((v._id || v.id) === id ? reversed : v)),
        receipts: state.receipts.map((v) => ((v._id || v.id) === id ? reversed : v)),
        loading: false,
      }));
      get().fetchVouchers();
      get().fetchSales();
      get().fetchPurchases();
      return reversed;
    } catch (err) {
      set({ loading: false });
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      throw err;
    }
  },

  fetchLedgerStatement: async ({ ledgerId, from, to }) => {
    set({ loading: true, error: null });
    const runOffline = async () => {
      const data = await computeOfflineLedgerStatement({
        ledgerId,
        from,
        to,
        state: get(),
      });
      set({ currentLedgerStatement: data, loading: false });
      return data;
    };

    if (isOffline()) {
      return runOffline();
    }
    try {
      const data = await accountingApi.statement(ledgerId, { from: from || '', to: to || '' });
      set({ currentLedgerStatement: data, loading: false });
      return data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) {
        return runOffline();
      }
      set({ error: err.message, loading: false, currentLedgerStatement: null });
      throw err;
    }
  },

  fetchTrialBalance: async (asOn) => {
    set({ loading: true });
    const runOffline = async () => {
      const data = await computeOfflineTrialBalance(asOn, get());
      set({ trialBalance: data, loading: false });
      return data;
    };
    if (isOffline()) return runOffline();
    try {
      const _tb = await accountingApi.trialBalance({ asOn: asOn || '' });
      const res = { data: { data: _tb } };
      const data = res.data.data || [];
      set({ trialBalance: data, loading: false });
      return data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      set({ error: err.message, loading: false });
      return [];
    }
  },

  fetchGroupedTrialBalance: async ({ asOn, withZeroBalance } = {}) => {
    const runOffline = async () => {
      const rows = await computeOfflineTrialBalance(asOn, get());
      return { rows, grandDebit: rows.reduce((s, r) => s + (r.debit || 0), 0), grandCredit: rows.reduce((s, r) => s + (r.credit || 0), 0) };
    };
    if (isOffline()) return runOffline();
    try {
      return await accountingApi.groupedTrialBalance({ asOn: asOn || '', withZeroBalance: !!withZeroBalance });
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      console.error('Fetch grouped trial balance failed:', err);
      return null;
    }
  },

  fetchProfitLoss: async (from, to) => {
    set({ loading: true });
    const runOffline = async () => {
      const data = await computeOfflineProfitLoss(from, to, get());
      set({ profitLoss: data, loading: false });
      return data;
    };
    if (isOffline()) return runOffline();
    try {
      const _pl = await accountingApi.profitLoss({ from: from || '', to: to || '' });
      const res = { data: { data: _pl } };
      set({ profitLoss: res.data.data, loading: false });
      return res.data.data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      set({ error: err.message, loading: false });
    }
  },

  fetchOutstanding: async (type, asOn) => {
    set({ loading: true });
    const runOffline = async () => {
      const data = await computeOfflineOutstanding(type, asOn, get());
      set({ outstandingReport: data, loading: false });
      return data;
    };
    if (isOffline()) return runOffline();
    try {
      const _os = await accountingApi.outstanding({ type, asOn: asOn || '' });
      const res = { data: { data: _os } };
      set({ outstandingReport: res.data.data || [], loading: false });
      return res.data.data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      set({ error: err.message, loading: false });
      return [];
    }
  },

  /** Full filterable Outstanding report — Bill Date range, Party/Broker/Station/Haste/Book/State/MSME multi-select. */
  fetchOutstandingReportFiltered: async (type, filters = {}) => {
    const runOffline = async () => {
      return computeOfflineOutstandingFiltered(type, filters, get());
    };
    if (isOffline()) return runOffline();
    try {
      const params = { type, ...filters };
      Object.keys(params).forEach((k) => {
        if (Array.isArray(params[k])) params[k] = params[k].join(',');
        if (params[k] === '' || params[k] == null) delete params[k];
      });
      // Select All on a big party list makes a URL the live server refuses (414): send it in the body then
      const long = new URLSearchParams(params).toString().length > 1500;
      const data = long ? await reportsApi.outstandingPost(params) : await reportsApi.outstanding(params);
      return data || [];
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      set({ error: err.message });
      return [];
    }
  },

  fetchOutstandingFilterOptions: async (type) => {
    const runOffline = async () => {
      return computeOfflineOutstandingFilterOptions(type, get());
    };
    if (isOffline()) return runOffline();
    try {
      const data = await reportsApi.outstandingFilterOptions({ type });
      return (
        data || {
          parties: [], brokers: [], stations: [], hastes: [], books: [], states: [], msmeTypes: [],
        }
      );
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      set({ error: err.message });
      return runOffline();
    }
  },

  fetchReportsBundle: async (startDate, endDate) => {
    const runOffline = async () => {
      return computeOfflineReportBundle(startDate, endDate, get());
    };
    if (isOffline()) return runOffline();
    try {
      const _rb = await reportsApi.bundle({ startDate: startDate || '', endDate: endDate || '' });
      const res = { data: { data: _rb } };
      return res.data.data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      console.error('Reports bundle failed:', err);
      return runOffline();
    }
  },

  fetchStockReport: async () => {
    const runOffline = async () => {
      return computeOfflineStockReport(get());
    };
    if (isOffline()) return runOffline();
    try {
      const _st = await reportsApi.stock();
      const res = { data: { data: _st } };
      return res.data.data;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      return [];
    }
  },

  fetchBooks: async () => {
    set({ loading: true });
    const loadCached = async () => {
      const cached = await getCachedEntities('books');
      if (cached.length > 0) return cached;
      const modules = ['sales', 'purchase', 'receipt', 'payment', 'millIssue', 'millRec', 'jobIssue', 'jobRec', 'ledger'];
      return modules.flatMap((m) => getDefaultBooksForModule(m));
    };

    if (isOffline()) {
      const books = await loadCached();
      set({ books, loading: false });
      return books;
    }
    try {
      const companyId = get().user?.companyId;
      const _books = await booksApi.list();
      const res = { data: { data: _books } };
      const raw = res.data.data || [];
      const books = Array.isArray(raw) ? raw : [];
      await cacheEntities('books', books.map((b) => ({ ...b, id: b._id || b.id })));
      set({ books, loading: false });
      return books;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await loadCached();
        set({ books: cached, loading: false });
        return cached;
      }
      console.error('Fetch books failed:', err);
      set({ error: err.message, loading: false });
      return [];
    }
  },

  fetchBooksByModule: async (moduleName) => {
    const mergeModuleBooks = (list) => {
      if (!Array.isArray(list) || !list.length) return list || [];
      set((state) => {
        const others = (state.books || []).filter((b) => b.module !== moduleName);
        return { books: [...others, ...list] };
      });
      return list;
    };

    const loadCached = async () => {
      const cached = await getCachedEntities('books');
      const filtered = cached.filter((b) => b.module === moduleName);
      if (filtered.length > 0) return mergeModuleBooks(filtered);
      return getDefaultBooksForModule(moduleName);
    };

    if (isOffline()) {
      return loadCached();
    }

    try {
      const _bm = await booksApi.byModule(moduleName);
      const res = { data: { data: _bm } };
      const data = res.data.data || [];
      if (data.length > 0) {
        await cacheEntities('books', data.map((b) => ({ ...b, id: b._id || b.id })));
        return mergeModuleBooks(data);
      }
      return loadCached();
    } catch (err) {
      if (isNetworkError(err)) {
        return loadCached();
      }
      console.error('Fetch books failed:', err);
      return getDefaultBooksForModule(moduleName);
    }
  },

  createBook: async (bookData) => {
    try {
      const _nb = await booksApi.create({
        ...bookData,
        companyId: get().user?.companyId
      });
      const res = { data: { data: _nb } };
      return res.data.data;
    } catch (err) {
      console.error('Create book failed:', err);
      throw err;
    }
  },

  updateBook: async (id, bookData) => {
    try {
      const _ub = await booksApi.update(id, {
        ...bookData,
        companyId: get().user?.companyId
      });
      return _ub;
    } catch (err) {
      console.error('Update book failed:', err);
      throw err;
    }
  },

  deleteBook: async (id) => {
    try {
      await booksApi.remove(id);
    } catch (err) {
      console.error('Delete book failed:', err);
      throw err;
    }
  },

  // --- SUBMASTERS ---
  fetchSubMasters: async (type = '') => {
    if (isOffline()) {
      const cached = await getCachedEntities('subMasters');
      const filtered = type ? cached.filter((sm) => sm.type === type) : cached;
      set({ subMasters: filtered });
      return filtered;
    }
    try {
      const _sm = await subMastersApi.list({ type });
      const res = { data: { data: _sm } };
      const data = res.data.data || [];
      if (!type) await cacheEntities('subMasters', data);
      set({ subMasters: data });
      return data;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getCachedEntities('subMasters');
        set({ subMasters: type ? cached.filter((sm) => sm.type === type) : cached });
        return cached;
      }
      console.error('Fetch sub-masters failed:', err);
      return [];
    }
  },

  addSubMaster: async (data) => {
    try {
      const _smc = await subMastersApi.create(data);
      const res = { data: { data: _smc } };
      const newRecord = res.data.data;
      set(state => ({ subMasters: [...state.subMasters, newRecord] }));
      return newRecord;
    } catch (err) {
      console.error('Add sub-master failed:', err);
      throw err;
    }
  },

  deleteSubMaster: async (id) => {
    try {
      await subMastersApi.remove(id);
      set(state => ({ subMasters: state.subMasters.filter(sm => sm._id !== id) }));
    } catch (err) {
      console.error('Delete sub-master failed:', err);
      throw err;
    }
  },

  updateSubMaster: async (id, data) => {
    try {
      const _smu = await subMastersApi.update(id, data);
      const res = { data: { data: _smu } };
      const updated = res.data.data;
      set((state) => ({
        subMasters: state.subMasters.map((sm) => (sm._id === id ? updated : sm))
      }));
      return updated;
    } catch (err) {
      console.error('Update sub-master failed:', err);
      throw err;
    }
  },

  // --- ORDERS ---
  fetchOrders: async (orderType = '') => {
    if (isOffline()) {
      const cached = await getCachedEntities('orders');
      const filtered = orderType ? cached.filter((o) => o.orderType === orderType) : cached;
      set({ orders: filtered });
      return filtered;
    }
    try {
      const _ord = await ordersApi.list({ orderType });
      const res = { data: { data: _ord } };
      const data = res.data.data || [];
      if (!orderType) await cacheEntities('orders', data);
      set({ orders: data });
      return data;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getCachedEntities('orders');
        set({ orders: orderType ? cached.filter((o) => o.orderType === orderType) : cached });
        return cached;
      }
      console.error('Fetch orders failed:', err);
      return [];
    }
  },

  addOrder: async (data) => {
    try {
      const _oc = await ordersApi.create(data);
      const res = { data: { data: _oc } };
      const newOrder = res.data.data;
      set(state => ({ orders: [...state.orders, newOrder] }));
      return newOrder;
    } catch (err) {
      console.error('Add order failed:', err);
      throw err;
    }
  },

  updateOrder: async (id, data) => {
    const updated = await ordersApi.update(id, data);
    set(state => ({ orders: state.orders.map((o) => (String(o._id) === String(id) ? updated : o)) }));
    return updated;
  },

  deleteOrder: async (id) => {
    await ordersApi.remove(id);
    set(state => ({ orders: state.orders.filter((o) => String(o._id) !== String(id)) }));
  },

  // --- RETURNS ---
  fetchReturns: async (returnType = '') => {
    if (isOffline()) {
      const cached = await getCachedEntities('returns');
      const filtered = returnType ? cached.filter((r) => r.returnType === returnType) : cached;
      set({ returns: filtered });
      return filtered;
    }
    try {
      const _ret = await returnsApi.list({ returnType });
      const res = { data: { data: _ret } };
      const data = res.data.data || [];
      if (!returnType) await cacheEntities('returns', data);
      set({ returns: data });
      return data;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getCachedEntities('returns');
        set({ returns: returnType ? cached.filter((r) => r.returnType === returnType) : cached });
        return cached;
      }
      console.error('Fetch returns failed:', err);
      return [];
    }
  },

  fetchOriginalBills: async (partyId, type) => {
    try {
      const data = await returnsApi.originalBills({ partyId, type });
      return data || [];
    } catch (err) {
      console.error('Fetch original bills failed:', err);
      return [];
    }
  },

  addReturn: async (data) => {
    try {
      const _rc = await returnsApi.create(data);
      const res = { data: { data: _rc } };
      const newReturn = res.data.data;
      set(state => ({ returns: [newReturn, ...state.returns] }));
      get().fetchSales();
      get().fetchPurchases();
      get().fetchInventory();
      get().fetchVouchers();
      return newReturn;
    } catch (err) {
      console.error('Add return failed:', err);
      throw err;
    }
  },

  // --- NOTES ---
  fetchNotes: async (noteType = '') => {
    if (isOffline()) {
      const cached = await getCachedEntities('notes');
      const filtered = noteType ? cached.filter((n) => n.noteType === noteType) : cached;
      set({ notes: filtered });
      return filtered;
    }
    try {
      const _notes = await notesApi.list({ noteType });
      const res = { data: { data: _notes } };
      const data = res.data.data || [];
      if (!noteType) await cacheEntities('notes', data);
      set({ notes: data });
      return data;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getCachedEntities('notes');
        set({ notes: noteType ? cached.filter((n) => n.noteType === noteType) : cached });
        return cached;
      }
      console.error('Fetch notes failed:', err);
      return [];
    }
  },

  addNote: async (data) => {
    data = withOperationId(data);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const localNote = {
        ...data,
        _id: localId,
        id: localId,
        noteNo: data.noteNo || `OFF-NT-${Date.now().toString().slice(-6)}`,
        offlinePending: true,
      };
      await saveOffline('notes', localNote);
      set((state) => ({ notes: [localNote, ...state.notes] }));
      return localNote;
    };
    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _nc = await notesApi.create(data);
      const res = { data: { data: _nc } };
      const newNote = res.data.data;
      set(state => ({ notes: [newNote, ...state.notes] }));
      return newNote;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      console.error('Add note failed:', err);
      throw err;
    }
  },

  /** Edit a posted note — backend reverses the old impact and re-posts in one transaction. */
  updateNote: async (id, data) => {
    const updated = await notesApi.update(id, data);
    set((state) => ({ notes: state.notes.map((n) => ((n._id || n.id) === id ? updated : n)) }));
    get().fetchSales();
    get().fetchPurchases();
    return updated;
  },

  /** Reverse a posted note — restores party balance, bill outstanding and GST/ITC. */
  reverseNote: async (id, reason = '') => {
    const reversed = await notesApi.reverse(id, { reason });
    set((state) => ({ notes: state.notes.map((n) => ((n._id || n.id) === id ? reversed : n)) }));
    get().fetchSales();
    get().fetchPurchases();
    return reversed;
  },

  /** Contra voucher — transfer between two Cash/Bank ledgers (Stage 3 financial engine). */
  postContra: async ({ fromLedgerId, toLedgerId, amount, entryDate, narration, operationId = newOperationId() }) => {
    const saveLocal = async () => {
      const localId = generateLocalId();
      const localContra = {
        _id: localId,
        id: localId,
        fromLedgerId,
        toLedgerId,
        amount,
        entryDate: entryDate || new Date().toISOString().split('T')[0],
        narration: narration || 'Contra Voucher',
        voucherType: 'Contra',
        offlinePending: true,
        operationId,
      };
      await saveOffline('payments', localContra, 'create', { endpoint: '/stage3/journals/contra' });
      set((state) => ({ vouchers: [localContra, ...state.vouchers] }));
      return localContra;
    };
    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      return await accountingApi.stage3.contra({ fromLedgerId, toLedgerId, amount, entryDate, narration, operationId });
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      console.error('Contra voucher failed:', err);
      throw err;
    }
  },

  // --- TDS / TCS ---
  fetchTdsSections: async () => {
    try {
      return await tdsApi.sections();
    } catch (err) {
      console.error('Fetch TDS sections failed:', err);
      return { tds: {}, tcs: {} };
    }
  },

  postTds: async (payload) => {
    try {
      return await tdsApi.postTds(payload);
    } catch (err) {
      console.error('Post TDS failed:', err);
      throw err;
    }
  },

  postTcs: async (payload) => {
    try {
      return await tdsApi.postTcs(payload);
    } catch (err) {
      console.error('Post TCS failed:', err);
      throw err;
    }
  },

  fetchTdsList: async (params) => {
    try {
      return await tdsApi.list(params);
    } catch (err) {
      console.error('Fetch TDS list failed:', err);
      return [];
    }
  },

  fetchTdsReport: async (params) => {
    try {
      return await tdsApi.report(params);
    } catch (err) {
      console.error('Fetch TDS/TCS report failed:', err);
      return null;
    }
  },

  // --- GST Compliance (Stage 4 engine) ---
  fetchGstr3b: async (period) => {
    const runOffline = async () => {
      return computeOfflineGstr3b(period, get());
    };
    if (isOffline()) return runOffline();
    try {
      return await stage4Api.gstr3b({ period });
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) return runOffline();
      console.error('Fetch GSTR-3B failed:', err);
      return runOffline();
    }
  },

  fetchGstr9: async (financialYear) => {
    try {
      return await stage4Api.gstr9({ financialYear });
    } catch (err) {
      console.error('Fetch GSTR-9 failed:', err);
      return null;
    }
  },

  fetchGstReconciliation: async (period) => {
    try {
      return await stage4Api.fullReconcile({ period });
    } catch (err) {
      console.error('Fetch GST reconciliation failed:', err);
      return null;
    }
  },

  // --- SYSTEM UTILITIES ---
  fetchMissingSeries: async (params) => {
    try {
      return await utilityApi.missingSeries(params);
    } catch (err) {
      console.error('Missing series scan failed:', err);
      return null;
    }
  },

  fetchDuplicateEntries: async () => {
    try {
      return await utilityApi.duplicateEntries();
    } catch (err) {
      console.error('Duplicate entry scan failed:', err);
      return null;
    }
  },

  fetchMismatchScan: async () => {
    try {
      return await stage4Api.fullReconcile();
    } catch (err) {
      console.error('Mismatch scan failed:', err);
      return null;
    }
  },

  fetchFinancialYears: async () => {
    try {
      return await masterDataApi.listFinancialYears();
    } catch (err) {
      console.error('Fetch financial years failed:', err);
      return [];
    }
  },

  createFinancialYear: async (body) => {
    try {
      return await masterDataApi.createFinancialYear(body);
    } catch (err) {
      console.error('Create financial year failed:', err);
      throw err;
    }
  },

  validateYearClose: async (financialYearId) => {
    try {
      return await stage3Api.validateClose({ financialYearId });
    } catch (err) {
      console.error('Validate close failed:', err);
      throw err;
    }
  },

  closeFinancialYear: async ({ financialYearId, nextFyCode }) => {
    try {
      return await stage3Api.closeYear({ financialYearId, nextFyCode });
    } catch (err) {
      console.error('Close year failed:', err);
      throw err;
    }
  },

  reopenFinancialYear: async ({ financialYearId, reason }) => {
    try {
      return await stage3Api.reopenYear({ financialYearId, reason });
    } catch (err) {
      console.error('Reopen year failed:', err);
      throw err;
    }
  },

  // --- CUTTING / BEAM ENTRY ---
  fetchCuttingEntries: async (params) => {
    try {
      return await cuttingBeamApi.listCutting(params);
    } catch (err) {
      console.error('Fetch cutting entries failed:', err);
      return [];
    }
  },

  addCuttingEntry: async (body) => {
    try {
      return await cuttingBeamApi.createCutting(body);
    } catch (err) {
      console.error('Add cutting entry failed:', err);
      throw err;
    }
  },

  fetchBeamEntries: async (params) => {
    try {
      return await cuttingBeamApi.listBeam(params);
    } catch (err) {
      console.error('Fetch beam entries failed:', err);
      return [];
    }
  },

  addBeamEntry: async (body) => {
    try {
      return await cuttingBeamApi.createBeam(body);
    } catch (err) {
      console.error('Add beam entry failed:', err);
      throw err;
    }
  },

  // --- VISITS ---
  fetchVisits: async () => {
    if (isOffline()) {
      const cached = await getCachedEntities('visits');
      set({ visits: cached });
      return cached;
    }
    try {
      const _v = await visitsApi.list();
      const res = { data: { data: _v } };
      const raw = res.data.data || res.data || [];
      const list = Array.isArray(raw) ? raw : [];
      await cacheEntities('visits', list);
      set({ visits: list });
      return list;
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await getCachedEntities('visits');
        set({ visits: cached });
        return cached;
      }
      console.error('Fetch visits failed:', err);
      return [];
    }
  },

  // --- VOUCHERS (Receipts & Payments) ---
  fetchVouchers: async (type = '') => {
    const loadCached = async () => {
      const cachedPayments = (await getCachedEntities('payments')).map(normalizeVoucher);
      const cachedReceipts = (await getCachedEntities('receipts')).map(normalizeVoucher);
      const statePayments = (get().payments || []).filter((p) => p.offlinePending);
      const stateReceipts = (get().receipts || []).filter((r) => r.offlinePending);
      const allPayments = [...statePayments, ...cachedPayments].filter(
        (v, i, arr) => arr.findIndex((x) => (x._id || x.id) === (v._id || v.id)) === i
      );
      const allReceipts = [...stateReceipts, ...cachedReceipts].filter(
        (v, i, arr) => arr.findIndex((x) => (x._id || x.id) === (v._id || v.id)) === i
      );
      const vouchers = [...allPayments, ...allReceipts];
      if (type === 'Payment') return allPayments;
      if (type === 'Receipt') return allReceipts;
      set({ vouchers, payments: allPayments, receipts: allReceipts });
      return vouchers;
    };
    if (isOffline()) {
      return loadCached();
    }
    try {
      const query = type ? `?type=${type}` : '';
      const _vq = await accountingApi.listVouchers(Object.fromEntries(new URLSearchParams((query || '').replace(/^\?/, ''))));
      const res = { data: { data: _vq } };
      const raw = res.data.data || [];
      const vouchers = (Array.isArray(raw) ? raw : []).map(normalizeVoucher);
      const payments = vouchers.filter((v) => v.type === 'Payment');
      const receipts = vouchers.filter((v) => v.type === 'Receipt');
      await cacheEntities('payments', payments);
      await cacheEntities('receipts', receipts);
      if (type) return vouchers;
      set({ vouchers, payments, receipts });
      return vouchers;
    } catch (err) {
      if (isNetworkError(err) || !navigator.onLine) {
        return loadCached();
      }
      console.error('Fetch vouchers failed:', err);
      return [];
    }
  },

  // --- MANUAL JOURNAL ---
  addJournalEntry: async (entryData) => {
    entryData = withOperationId(entryData);
    const saveLocal = async () => {
      const localId = generateLocalId();
      const localVoucher = {
        ...entryData,
        _id: localId,
        id: localId,
        voucherType: 'Journal',
        offlinePending: true,
      };
      await saveOffline('payments', localVoucher, 'create', { endpoint: '/accounting/journal' });
      set((state) => ({ vouchers: [localVoucher, ...state.vouchers] }));
      return localVoucher;
    };
    if (isOffline() && canSaveOffline(get)) return saveLocal();
    try {
      const _je = await accountingApi.journal(entryData);
      const res = { data: { data: _je } };
      return res.data.data;
    } catch (err) {
      if ((isNetworkError(err) || !navigator.onLine) && canSaveOffline(get)) return saveLocal();
      console.error('Add journal entry failed:', err);
      throw err;
    }
  },

  // --- COMPANY USERS ---
  fetchCompanyUsers: async () => {
    try {
      const _users = await usersApi.list();
      const res = { data: { data: _users } };
      const users = (res.data.data || []).map(normalizeUser);
      set({ companyUsers: users });
      return users;
    } catch (err) {
      console.error('Fetch company users failed:', err);
      return [];
    }
  },

  addCompanyUser: async (userData) => {
    const _nu = await usersApi.create(userData);
    const res = { data: { data: _nu } };
    const user = normalizeUser(res.data.data);
    set(state => ({ companyUsers: [...state.companyUsers, user] }));
    return user;
  },

  updateCompanyUser: async (id, userData) => {
    const _uu = await usersApi.update(id, userData);
    const res = { data: { data: _uu } };
    const user = normalizeUser(res.data.data);
    set(state => ({
      companyUsers: state.companyUsers.map(u => (u._id === id || u.id === id ? user : u))
    }));
    return user;
  },

  deactivateCompanyUser: async (id) => {
    await usersApi.remove(id);
    set(state => ({
      companyUsers: state.companyUsers.filter(u => u._id !== id && u.id !== id)
    }));
  },

  // --- UI ACTIONS ---
  toggleTheme: () => set((state) => ({ theme: state.theme === 'light' ? 'dark' : 'light' })),
  clearError: () => set({ error: null }),

  fetchDashboardSummary: async () => {
    const started = Date.now();
    set({ dashboardLoading: true });

    const computeLocalSummary = () => {
      const state = get();
      const todayStr = new Date().toISOString().slice(0, 10);
      const monthStartStr = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10);

      const sales = state.sales || [];
      const purchases = state.purchases || [];
      const lots = state.inventoryLots || [];
      const jobs = state.jobWorkEntries || [];
      const parties = state.parties || [];

      const salesToday = sales.filter((s) => (s.date || '').slice(0, 10) === todayStr);
      const purchaseToday = purchases.filter((p) => (p.date || '').slice(0, 10) === todayStr);
      const salesMonth = sales.filter((s) => (s.date || '').slice(0, 10) >= monthStartStr);
      const purchaseMonth = purchases.filter((p) => (p.date || '').slice(0, 10) >= monthStartStr);

      const salesMonthAmount = salesMonth.reduce((s, x) => s + Number(x.netAmount || x.totalAmount || 0), 0);
      const purchaseMonthAmount = purchaseMonth.reduce((s, x) => s + Number(x.netAmount || x.totalAmount || 0), 0);

      const receivable = sales.reduce((s, x) => s + Math.max(0, Number(x.netAmount || x.totalAmount || 0) - Number(x.paidAmount || 0)), 0);
      const payable = purchases.reduce((s, x) => s + Math.max(0, Number(x.netAmount || x.totalAmount || 0) - Number(x.paidAmount || 0)), 0);

      return {
        asOf: new Date().toISOString(),
        salesToday: { count: salesToday.length, amount: salesToday.reduce((s, x) => s + Number(x.netAmount || x.totalAmount || 0), 0) },
        purchaseToday: { count: purchaseToday.length, amount: purchaseToday.reduce((s, x) => s + Number(x.netAmount || x.totalAmount || 0), 0) },
        salesMonthAmount,
        purchaseMonthAmount,
        profitProxy: salesMonthAmount - purchaseMonthAmount,
        cashToday: 0,
        receivable,
        payable,
        outstandingNet: receivable - payable,
        lowStockLots: lots.filter((l) => Number(l.balanceQty ?? l.qty ?? 0) > 0 && Number(l.balanceQty ?? l.qty ?? 0) < 50).length,
        availableLots: lots.filter((l) => Number(l.balanceQty ?? l.qty ?? 0) > 0).length,
        openJobs: jobs.filter((j) => j.status === 'Issued' || j.status === 'In-Process').length,
        partiesCount: parties.length,
        topCustomers: [],
        topSuppliers: [],
      };
    };

    if (isOffline()) {
      const data = computeLocalSummary();
      set({ dashboardSummary: data, dashboardLoading: false });
      return data;
    }

    try {
      const data = await dashboardApi.summary();
      const elapsed = Date.now() - started;
      const wait = Math.max(0, 450 - elapsed);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      set({ dashboardSummary: data, dashboardLoading: false });
      return data;
    } catch (err) {
      const data = computeLocalSummary();
      set({ dashboardSummary: data, dashboardLoading: false });
      return data;
    }
  },
}));

export default useStore;
