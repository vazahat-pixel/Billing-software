import { useEffect, useState } from 'react';
import { get, unwrap, asArray } from '../api/http';

/**
 * Books and GST slabs the super admin keeps for every company (GET /global-masters).
 * One shared fetch, refreshed every few minutes; an offline / older server just gives none.
 */
const TTL = 5 * 60 * 1000;
let cache = { at: 0, list: [] };
let inflight = null;
const listeners = new Set();

export function loadGlobalMasters(force = false) {
  if (!force && cache.at && Date.now() - cache.at < TTL) return Promise.resolve(cache.list);
  if (inflight) return inflight;
  inflight = unwrap(get('/global-masters'))
    .then((d) => asArray(d, ['items', 'data']))
    .catch(() => cache.list)
    .then((list) => {
      cache = { at: Date.now(), list: Array.isArray(list) ? list : [] };
      inflight = null;
      listeners.forEach((fn) => fn(cache.list));
      return cache.list;
    });
  return inflight;
}

export function useGlobalMasters() {
  const [list, setList] = useState(cache.list);
  useEffect(() => {
    listeners.add(setList);
    loadGlobalMasters().then(setList);
    return () => listeners.delete(setList);
  }, []);
  return list;
}

/** Global books of a module, shaped like Book rows. */
export const globalBooksFor = (list, moduleName) => (list || [])
  .filter((g) => g.kind === 'book' && g.module === moduleName && g.isActive !== false)
  .map((g) => ({ _id: `global_book_${g._id}`, id: `global_book_${g._id}`, name: g.name, code: g.code || '', module: moduleName, global: true }));

/** Global GST slabs as Item-master options { value, label, rate, sgst, cgst, igst, cess }. */
export const globalTaxSlabs = (list) => (list || [])
  .filter((g) => g.kind === 'taxSlab' && g.isActive !== false)
  .map((g) => ({ value: g.name, label: g.name, rate: Number(g.igstRate || 0), sgst: Number(g.sgstRate || 0), cgst: Number(g.cgstRate || 0), igst: Number(g.igstRate || 0), cess: Number(g.cessRate || 0), global: true }));

/** Global names of one simple kind ('billType' | 'bankName'), active only, as plain strings. */
export const globalNames = (list, kind) => (list || [])
  .filter((g) => g.kind === kind && g.isActive !== false)
  .map((g) => String(g.name || '').trim())
  .filter(Boolean);
