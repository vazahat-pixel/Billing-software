/** Arithmetic of the JSM order form (I_Tran_Sl_Order1 / I_Tran_Pu_Order1). */
export const round2 = (n) => Number((Number(n) || 0).toFixed(2));

export const ORDER_UNITS = ['MTRS', 'PCS', 'KGS'];
export const normUnit = (u) => {
  const s = String(u || '').trim().toUpperCase();
  if (/^(PC|NO|TH)/.test(s)) return 'PCS';
  if (/^K/.test(s)) return 'KGS';
  return 'MTRS';
};

/** Cut × Pcs fills Qty when either changes; Amount = Pcs × Rate for a PCS rate, else Qty × Rate. */
export function computeLine(row, changed = '') {
  const pcs = Number(row.pcs) || 0;
  const cut = Number(row.cut) || 0;
  const rate = Number(row.rate) || 0;
  const qty = (changed === 'cut' || changed === 'pcs') && cut > 0 ? Number((cut * pcs).toFixed(3)) : row.mts;
  const base = normUnit(row.unit) === 'PCS' || !(Number(qty) > 0) ? pcs : Number(qty);
  return { ...row, mts: qty, amount: round2(base * rate) };
}

/** A % typed on an Add / Less line gives its amount on the gross; without a % the amount typed stays. */
export const addLessAmount = (line, gross) => (Number(line.per) > 0 ? round2((gross * Number(line.per)) / 100) : round2(line.amount));

export function orderTotals(lines, addLess) {
  const sum = (f) => lines.reduce((s, l) => s + (Number(l[f]) || 0), 0);
  const gross = round2(sum('amount'));
  let totalAdd = 0;
  let totalLess = 0;
  for (const a of addLess) {
    const amt = addLessAmount(a, gross);
    if (a.sign === '-') totalLess += amt; else totalAdd += amt;
  }
  totalAdd = round2(totalAdd);
  totalLess = round2(totalLess);
  const exact = round2(gross + totalAdd - totalLess);
  const net = Math.round(exact);
  return { pcs: sum('pcs'), mts: Number(sum('mts').toFixed(3)), gross, totalAdd, totalLess, roundOff: round2(net - exact), net };
}

/** C = fully supplied (or the order closed), P = still pending. */
export function lineStatus(line, order, isSales) {
  if (!order) return '';
  if (order.status === 'Closed') return 'C';
  const done = (a, b) => Number(a) > 0 && Number(b) >= Number(a) - 0.001;
  const mts = isSales ? Math.max(line.shippedMts || 0, line.invoicedMts || 0) : line.receivedMts;
  const pcs = isSales ? Math.max(line.shippedPcs || 0, line.invoicedPcs || 0) : line.receivedPcs;
  return done(line.mts, mts) || (!(Number(line.mts) > 0) && done(line.pcs, pcs)) ? 'C' : 'P';
}

/** Next number of the series: the highest number used + 1. */
export function nextOrderNo(orders) {
  const max = orders.reduce((m, o) => Math.max(m, parseInt(/(\d+)$/.exec(String(o.orderNo || '').trim())?.[1] || 0, 10)), 0);
  return String(max + 1);
}
