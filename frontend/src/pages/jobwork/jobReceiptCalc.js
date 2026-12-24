/** Job Receipt (Additional Job Receipt) line & bill calculations */

export const PQK_OPTIONS = [
  { value: 'P', label: 'Pcs' },
  { value: 'Q', label: 'Qty' },
  { value: 'K', label: 'Kgs' },
];

export const TYPE_OPTIONS = [
  { value: 'INVOICE IN STATE', label: 'INVOICE IN STATE' },
  { value: 'INVOICE OUT STATE', label: 'INVOICE OUT STATE' },
  { value: 'EXPORT', label: 'EXPORT' },
];

export const RCM_OPTIONS = [
  { value: 'No', label: 'No' },
  { value: 'Yes', label: 'Yes' },
];

export const blankLine = () => ({
  id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  jobId: '',
  lotNo: '',
  chlnNo: '',
  itemName: '',
  finishItem: '',
  cut: '',
  issuePcsRef: '',
  issueMtsRef: '',
  recPcs: '',
  recMts: '',
  chadti: '0.00',
  dmgPcs: '',
  jRate: '',
  pqk: 'Q',
  jobAmt: 0,
  cp: '',
  jobcardNo: '',
});

/** Shortage % between issued qty and received qty for a line (0 when no issued reference). */
export const lineShortagePct = (line) => {
  const issued = Number(line.issueMtsRef) || 0;
  if (issued <= 0) return 0;
  const received = Number(line.recMts) || 0;
  return Number((((issued - received) / issued) * 100).toFixed(2));
};

export const lineQty = (line) => {
  if (line.pqk === 'P') return Number(line.recPcs) || 0;
  if (line.pqk === 'K') return Number(line.recMts) || 0;
  return Number(line.recMts) || 0;
};

export const lineJobAmt = (line) => {
  const qty = lineQty(line);
  const rate = Number(line.jRate) || 0;
  return Number((qty * rate).toFixed(2));
};

export const jobToLine = (job) => {
  const issueQty = Number(job.issueQty) || 0;
  const issuePcs = Number(job.issuePcs) || 0;
  const receivedQty = Number(job.receivedQty) || 0;
  const receivedPcs = Number(job.receivedPcs) || 0;

  const pendingQty = Math.max(0, Number((issueQty - receivedQty).toFixed(2)));
  const pendingPcs = Math.max(0, issuePcs - receivedPcs);

  // saved with its bill footer, processCharges is the taxable (after Add / Less): the rate comes off the gross
  const bf = job.billFooter && Number(job.billFooter.taxable) > 0 ? job.billFooter : null;
  const charges = bf
    ? Number(job.processCharges || 0) * Number(bf.gross || 0) / Number(bf.taxable)
    : Number(job.processCharges || 0);
  const rate =
    Number(job.jobRate) ||
    (issueQty > 0 ? charges / issueQty : 0) ||
    0;
  const itemName =
    job.lotId?.itemId?.name ||
    job.lotId?.itemName ||
    job.lotId?.name ||
    '';

  const line = {
    id: job._id,
    jobId: job._id,
    lotNo: job.lotId?.lotId || job.lotId?.code || '',
    chlnNo: job.challanNo || job.jobCardNo || '',
    itemName,
    finishItem: job.outputItemId?.name || job.finish || '',
    cut: '',
    issuePcsRef: pendingPcs > 0 ? pendingPcs : (issuePcs || ''),
    issueMtsRef: pendingQty > 0 ? pendingQty : (issueQty || ''),
    recPcs: pendingPcs > 0 ? pendingPcs : (issuePcs || ''),
    recMts: pendingQty > 0 ? pendingQty : (issueQty || ''),
    jRate: rate ? rate.toFixed(2) : '',
    pqk: 'Q',
    jobAmt: 0,
    cp: '',
    jobcardNo: job.jobCardNo || '',
  };
  line.jobAmt = lineJobAmt(line);
  return line;
};

export const calcJobReceipt = (lines, footer, header) => {
  const linesWithAmt = (lines || []).map((l) => ({
    ...l,
    jobAmt: lineJobAmt(l),
  }));

  const gross = linesWithAmt.reduce((s, l) => s + (Number(l.jobAmt) || 0), 0);
  const add = Number(footer.addAmt) || 0;
  const less = Number(footer.lessAmt) || 0;
  const ol1 = Number(footer.otherLess1Amt) || 0;
  const ol2 = Number(footer.otherLess2Amt) || 0;
  const taxable = Math.max(0, gross + add - less - ol1 - ol2);

  const taxRate = Number(footer.taxRate) || 0;
  const inState = header.type === 'INVOICE IN STATE';
  const gstTotal = Number(((taxable * taxRate) / 100).toFixed(2));

  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  if (inState) {
    cgst = Number((gstTotal / 2).toFixed(2));
    sgst = Number((gstTotal - cgst).toFixed(2)); // ensures cgst+sgst = gstTotal exactly
  } else {
    igst = gstTotal;
  }
  const totalGst = Number((cgst + sgst + igst).toFixed(2));

  const tdsOn = Number(footer.tdsOnAmount) || taxable;
  const tdsPct = Number(footer.tdsPercent) || 0;
  // JSM (I_JOB_RECEIPT): TDS_AMT is in whole rupees (1% of 39,069.30 = 391), NET_TOT is rounded to the rupee
  // (ROUND_OFF) and the party is credited NET_TOT, TDS debited to it separately.
  const tdsAmt = Math.round((tdsOn * tdsPct) / 100);

  const rcm = header.reverseCharge === 'Yes' ? Number(footer.rcmCharge) || 0 : 0;
  const preRound = Number((taxable + totalGst + rcm).toFixed(2));
  const typedRound = footer.roundOff !== '' && footer.roundOff != null && Number.isFinite(Number(footer.roundOff));
  const roundOff = typedRound ? Number(footer.roundOff) : Number((Math.round(preRound) - preRound).toFixed(2));
  const net = Number((preRound + roundOff).toFixed(2));
  const final = Number((net - tdsAmt).toFixed(2));

  return {
    gross,
    taxable,
    cgst,
    sgst,
    igst,
    totalGst,
    tdsAmt,
    roundOff,
    net,
    final,
    linesWithAmt,
  };
};
