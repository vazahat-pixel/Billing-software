/**
 * Job / Mill Receipt screens open BILL BY BILL, as JSM does (one Serial = one bill, with its own lines,
 * Add / Less / TDS and totals) — not challan by challan.
 *
 * Display only: built from what is already saved on the challans —
 *  - job.receipts[]     : each receipt line (bill no, serial, date, qty, pcs, rate, amount, finish item);
 *  - job.processBills[] : the bill's own header on its first challan (net, TDS, GST, and from the JSM
 *                         import the Add / Less %, round off, remarks in `jsm`).
 * A challan received in this software (no receipts[] line for it) stays one record as before, so the
 * screen opens it exactly as it always did. Nothing here is saved or recalculated into the data.
 */
const idOf = (x) => String(x?._id || x?.id || x || '');
const ymd = (d) => {
  if (!d) return '';
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? String(d).slice(0, 10) : t.toISOString().slice(0, 10);
};
const serialNum = (s) => {
  const n = parseInt(String(s || '').replace(/\D/g, ''), 10);
  return Number.isNaN(n) ? Number.MAX_SAFE_INTEGER : n;
};

export function buildReceiptBills(jobs) {
  const out = [];
  const byKey = new Map();
  for (const job of jobs || []) {
    const party = idOf(job.workerId);
    const recs = Array.isArray(job.receipts) ? job.receipts : [];
    let recQty = 0;
    for (const r of recs) {
      recQty += Number(r.finishQty) || 0;
      const key = `${party}|${r.serialNo || ''}|${r.billNo || ''}|${ymd(r.date)}`;
      let b = byKey.get(key);
      if (!b) {
        b = { key, partyId: party, party: job.workerId, serialNo: String(r.serialNo || ''), billNo: String(r.billNo || ''), date: r.date, lines: [], bill: null, fromJob: false };
        byKey.set(key, b);
        out.push(b);
      }
      b.lines.push({ job, receipt: r });
    }
    const received = job.status === 'Received' || job.status === 'Partial';
    const beyond = (Number(job.receivedQty) || 0) - recQty > 0.01;
    if (received && (!recs.length || beyond)) {
      out.push({
        key: `job:${idOf(job)}`, partyId: party, party: job.workerId, serialNo: String(job.serialNo || ''),
        billNo: String(job.billChNo || job.challanNo || job.jobCardNo || ''), date: job.receiveDate || job.issueDate,
        lines: [{ job, receipt: null }], bill: null, fromJob: true, jobId: idOf(job),
      });
    }
  }
  // lines in JSM's own order (its line number SR_NO), then as saved
  for (const b of out) {
    if (b.lines.length > 1) b.lines = b.lines.map((l, i) => ({ l, i })).sort((x, y) => ((Number(x.l.receipt?.srNo) || 1e9) - (Number(y.l.receipt?.srNo) || 1e9)) || (x.i - y.i)).map((x) => x.l);
  }
  // the bill header sits on the bill's first challan
  const billIndex = new Map();
  for (const b of out) if (!b.fromJob) billIndex.set(`${b.partyId}|${b.billNo}|${ymd(b.date)}`, [...(billIndex.get(`${b.partyId}|${b.billNo}|${ymd(b.date)}`) || []), b]);
  for (const job of jobs || []) {
    for (const pb of job.processBills || []) {
      const cands = billIndex.get(`${idOf(job.workerId)}|${pb.billNo || ''}|${ymd(pb.billDate)}`) || [];
      const sr = pb.jsm?.serialNo;
      const b = cands.find((x) => !x.bill && (!sr || x.serialNo === String(sr))) || cands.find((x) => !x.bill);
      if (b) b.bill = pb;
    }
  }
  return out.sort((a, b) => (ymd(a.date).localeCompare(ymd(b.date))) || (serialNum(a.serialNo) - serialNum(b.serialNo)));
}

/** P / Q / K the stored amount was worked on (pcs, metres or kgs × rate). */
export function pqkOf(receipt) {
  const rate = Number(receipt?.rate) || 0;
  const amt = Number(receipt?.amount) || 0;
  if (!rate || !amt) return 'Q';
  const near = (q) => Math.abs((Number(q) || 0) * rate - amt) < 0.6;
  if (near(receipt.finishQty ?? receipt.recQty)) return 'Q';
  if (near(receipt.pcs)) return 'P';
  if (near(receipt.kgs ?? receipt.recKgs)) return 'K';
  return 'Q';
}

/** The bill's stored totals, shown as JSM shows them (Net already rounded, Final = Net - TDS). */
export function storedBillTotals(b) {
  const pb = b?.bill;
  if (!pb) return null;
  const gross = Number(pb.subTot ?? 0) || b.lines.reduce((s, l) => s + (Number(l.receipt?.amount) || 0), 0);
  const cgst = Number(pb.cgst) || 0;
  const sgst = Number(pb.sgst) || 0;
  const igst = Number(pb.igst) || 0;
  const net = Number(pb.netAmount) || 0;
  const tds = Number(pb.tdsAmount) || 0;
  return {
    gross,
    taxable: Number(pb.taxable) || gross,
    cgst, sgst, igst,
    totalGst: Number((cgst + sgst + igst).toFixed(2)),
    tdsAmt: tds,
    net,
    final: Number((net - tds).toFixed(2)),
  };
}

export const billYmd = ymd;
