/**
 * Entitlements — what this company may use, and how much quota is left.
 *
 * Reads /config/entitlements, which the backend computes from the same
 * resolver the API gate uses. The UI must never recompute this from the plan
 * itself: if the two ever disagreed, a module would look open and then 403.
 *
 * Falls back to permissive (everything on) when the call fails, matching the
 * backend's own degraded behaviour — a monitoring blip must not lock the
 * operator out of a product they paid for.
 */
import { useCallback, useEffect, useState } from 'react';
import { configApi } from '../api';
import useStore from '../store/useStore';
import { isOffline } from '../utils/networkStatus';

const REFRESH_MS = 60_000;

const PERMISSIVE = {
  modules: {},
  entitledModules: {},
  enabledModules: {},
  status: 'unknown',
  daysLeft: null,
  isUsable: true,
  isReadOnly: false,
  plan: null,
  limits: {},
  license: null,
  usage: null,
  degraded: true,
};

/** How long the menus wait for the first answer when this computer has none remembered. */
const FIRST_ANSWER_MS = 6000;

let cached = null;
let cachedFor = null;
let inflight = null;

/**
 * The last answer is remembered per company, so a refresh opens with the right menus at once instead of
 * showing everything until the server replies. Only what is shown or hidden is kept, never status or quota.
 */
const REMEMBER_KEY = 'erp_entitlements_seen';
const companyNow = () => {
  const user = useStore.getState().user;
  return user?.companyId ? String(user.companyId?._id || user.companyId) : '';
};
const recall = (companyId) => {
  if (!companyId) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null');
    return saved?.companyId === companyId ? { ...PERMISSIVE, ...saved.shown } : null;
  } catch { return null; }
};
const remember = (companyId, data) => {
  if (!companyId || !data || data.degraded) return;
  const { modules, entitledModules, enabledModules, menuOff } = data;
  try {
    localStorage.setItem(REMEMBER_KEY, JSON.stringify({ companyId, shown: { modules, entitledModules, enabledModules, menuOff } }));
  } catch { /* storage full or blocked: the next refresh just waits for the server */ }
};
const listeners = new Set();

const publish = (value) => {
  cached = value;
  listeners.forEach((fn) => {
    try { fn(value); } catch { /* a bad subscriber must not break the rest */ }
  });
};

export const fetchEntitlements = async ({ force = false } = {}) => {
  const companyId = companyNow();
  if (cachedFor !== companyId) { cached = null; cachedFor = companyId; inflight = null; }
  if (isOffline()) return cached || recall(companyId) || PERMISSIVE;
  if (cached && !force) return cached;
  if (inflight) return inflight;

  const run = (async () => {
    try {
      const data = await configApi.entitlements({ silent: true });
      if (cachedFor !== companyId) return cached; // the company was changed meanwhile
      remember(companyId, data);
      publish(data || PERMISSIVE);
      return cached;
    } catch {
      if (cachedFor === companyId) publish(cached || recall(companyId) || PERMISSIVE);
      return cached;
    } finally {
      if (inflight === run) inflight = null;
    }
  })();
  inflight = run;

  return inflight;
};

/** Drop the cache — call after anything that changes the plan or quota. */
export const invalidateEntitlements = () => {
  cached = null;
};

export const useEntitlements = () => {
  const token = useStore((s) => s.token);
  const companyId = useStore((s) => String(s.user?.companyId?._id || s.user?.companyId || ''));
  const known = () => (cachedFor === companyId ? cached : null) || recall(companyId);
  const [entitlements, setEntitlements] = useState(() => known() || PERMISSIVE);
  const [loading, setLoading] = useState(() => !(cachedFor === companyId && cached));
  // False only while nothing is known yet about what this company may see.
  const [ready, setReady] = useState(() => !token || isOffline() || !!known());

  useEffect(() => {
    if (!token) {
      cached = null;
      setEntitlements(PERMISSIVE);
      setLoading(false);
      setReady(true);
      return undefined;
    }

    let alive = true;
    const start = known();
    if (start) setEntitlements(start);
    setReady(!!start || isOffline());
    listeners.add(setEntitlements);

    fetchEntitlements().then((value) => {
      if (!alive) return;
      if (value) setEntitlements(value);
      setLoading(false);
      setReady(true);
    });
    const giveUp = setTimeout(() => { if (alive) setReady(true); }, FIRST_ANSWER_MS);

    const id = setInterval(() => fetchEntitlements({ force: true }), REFRESH_MS);

    return () => {
      alive = false;
      listeners.delete(setEntitlements);
      clearInterval(id);
      clearTimeout(giveUp);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, companyId]);

  /** Is this module usable right now? Unknown keys default to yes. */
  const hasModule = useCallback(
    (key) => entitlements.modules?.[key] !== false,
    [entitlements]
  );

  /**
   * Is it locked because the plan does not include it (an upsell), rather than
   * because the admin switched it off (a support question)?
   */
  const isUpsell = useCallback(
    (key) => entitlements.entitledModules?.[key] === false,
    [entitlements]
  );

  const refresh = useCallback(() => fetchEntitlements({ force: true }), []);

  return {
    entitlements,
    loading,
    ready,
    hasModule,
    isUpsell,
    refresh,
    status: entitlements.status,
    daysLeft: entitlements.daysLeft,
    isReadOnly: !!entitlements.isReadOnly,
    plan: entitlements.plan,
    usage: entitlements.usage,
  };
};

export default useEntitlements;
