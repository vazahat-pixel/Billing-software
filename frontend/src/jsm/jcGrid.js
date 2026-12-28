/**
 * JSM's report grid (AA_Rpt_GridReport_JC.XDataFill_On_DridView) as a pure function.
 * Builds the visible columns from an STP_REPORT layout variant and turns query rows into grid lines:
 * group headers, group totals, detail rows and GRAND TOTAL, with JSM's colors and number/date formats.
 */

// JSM's grid shows up to 17 columns (2B Matching: Gst.No … Jsm.Cgst, PuType); every other layout has 16 or fewer.
export const MAX_COLUMNS = 17;
// JSM prints these as the average of the rows (its views use AVG(IT_RATE) AS AVG_RATE), not a sum
const AVERAGED = new Set(['RATE', 'IT_RATE', 'SHTG', 'TDS_PER']);

/** Columns of `layoutName` shown in `variant`, in JSM order (max 16). */
export function layoutColumns(layouts, layoutName, variant, opts = {}) {
  const cols = variantColumns(layouts, layoutName, variant, opts);
  // An unconfigured variant shows no columns in JSM until "Z-Set Column" is used; show variant 1's instead.
  if (!cols.length && variant !== 1) return variantColumns(layouts, layoutName, 1, opts);
  return cols;
}

function variantColumns(layouts, layoutName, variant, { captions = {}, fallback } = {}) {
  const modes = layouts?.[layoutName];
  let cols = [];
  if (modes) {
    for (const [mode, fields] of Object.entries(modes)) {
      for (const f of fields) {
        const v = f.variants?.[variant];
        if (!v) continue;
        cols.push({
          field: f.field,
          caption: captions[f.field] ?? f.caption ?? f.field,
          kind: f.kind || 'C',
          total: Boolean(f.total),
          dec: v.dec ?? f.dec ?? 0,
          len: v.len ?? f.len ?? 0,
          order: v.order ?? 99,
          srNo: f.srNo ?? 0,
          mode,
        });
      }
    }
    // JSM leaves a column it created itself at order 99; those keep the view's own column order (SRNO)
    cols.sort((a, b) => (a.order - b.order) || (a.srNo - b.srNo));
  }
  if (!cols.length && fallback) {
    cols = fallback.map((f, i) => ({
      total: false, dec: 0, len: 10, mode: 'S', ...f, caption: captions[f.field] ?? f.caption, order: i,
    }));
  }
  return cols.slice(0, MAX_COLUMNS);
}

/** VB Strings.Format(x, "#0.00") — no grouping separators. */
export function formatNumber(value, dec) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  return n.toFixed(Math.max(0, dec || 0));
}

export function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}-${mm}-${d.getUTCFullYear()}`;
}

// JSM prints piece counts as whole numbers (432068, not 432068.00).
const isPcs = (col) => /PCS/i.test(String(col.field || ''));
const decOf = (col, value) => (isPcs(col) && Number.isInteger(Number(value)) ? 0 : col.dec);

function cellText(col, value) {
  if (value === null || value === undefined) return '';
  if (col.kind === 'N') return formatNumber(value, decOf(col, value));
  if (col.kind === 'D') return formatDate(value);
  return String(value);
}

/**
 * @returns {Array<{type:'header'|'note'|'total'|'detail'|'grand', level?:number, cells:string[], style?:object}>}
 */
export function buildGridLines(rows, columns, grid) {
  const groups = (grid.groupColumns || []).slice(0, 3);
  // JSM captions its group lines in capitals (PARTYNAME - X / PARTYNAME-TOTAL).
  const displays = (grid.groupDisplays || []).map((d) => String(d ?? '').toUpperCase());
  const primary = grid.primaryDetailColumn || 'XNOTHING';
  const n = columns.length;
  const lines = [];
  // JSM prints the party's address, city and broker under its group heading, and its ledger balance beside the name
  // ("Party Name : X  L.Bal. 1200.00 DR"). Reports ask for them with groupNotes { level: [{ label, fields }] } and
  // ledgerBal { level, field }.
  const balanceOf = (level, row) => {
    if (grid.ledgerBal?.level !== level) return '';
    const v = Number(row[grid.ledgerBal.field] || 0);
    return `   L.Bal. ${Math.abs(v).toFixed(2)}${v ? (v > 0 ? ' DR' : ' CR') : ''}`;
  };
  const addNotes = (level, row) => {
    for (const note of grid.groupNotes?.[level] || []) {
      const text = note.fields.map((f) => String(row[f] ?? '').trim()).filter(Boolean).join(' , ');
      if (!text) continue;
      const cells = new Array(n).fill('');
      cells[0] = `${note.label ? `${note.label} : ` : '      '}${text}`;
      lines.push({ type: 'note', level, cells });
    }
  };
  const blank = () => new Array(n).fill('');
  const acc = [new Array(n).fill(0), new Array(n).fill(0), new Array(n).fill(0), new Array(n).fill(0)];
  const counts = [0, 0];
  const totalLine = (label, arr, rowsCount, style, level, type = 'total') => {
    const cells = blank();
    cells[0] = label;
    columns.forEach((c, i) => {
      if (c.kind !== 'N' || !c.total || (i === 0)) return;
      const v = AVERAGED.has(String(c.field).toUpperCase()) && rowsCount ? arr[i] / rowsCount : arr[i];
      cells[i] = formatNumber(v, decOf(c, v));
    });
    lines.push({ type, level, cells, style });
  };

  let prev = ['\u0000', '\u0000', '\u0000'];
  let open2 = true;
  let open3 = true;
  let prevPrimary = null;

  rows.forEach((row, j) => {
    const val = (k) => String(row[groups[k]] ?? '').trim();
    let first = 1;
    if (primary === 'XNOTHING') first = 1;
    else {
      const p = String(row[primary] ?? '');
      first = prevPrimary !== p ? 1 : 2;
      prevPrimary = p;
    }

    if (j !== 0) {
      const t1 = val(0);
      if (groups[1]) {
        const t2 = val(1);
        if (t1 !== prev[0] || t2 !== prev[1]) { open2 = true; open3 = true; }
      }
      if (groups[2]) {
        const t3 = val(2);
        if (val(1) !== prev[1] || t3 !== prev[2]) open3 = true;
      }
      if (groups[2] && open3) {
        totalLine(`${displays[2] || ''}-TOTAL`, acc[3], 0, { background: 'azure', fontWeight: 700 }, 3);
        acc[3] = new Array(n).fill(0);
      }
      if (groups[1] && open2) {
        totalLine(`${displays[1] || ''}-TOTAL`, acc[2], 0, { background: 'white', fontWeight: 700 }, 2);
        acc[2] = new Array(n).fill(0);
      }
      if (groups[0] !== undefined && t1 !== prev[0]) {
        totalLine(`${displays[0] || ''}-TOTAL`, acc[1], counts[0], { background: 'white', fontWeight: 700 }, 1);
        acc[1] = new Array(n).fill(0);
        counts[0] = 0;
      }
    }

    if (groups[0] !== undefined) {
      const t1 = val(0);
      if (t1 !== prev[0]) {
        prev[0] = t1;
        const cells = blank();
        cells[0] = `${grid.plainHeads ? t1 : `${displays[0] || ''} - ${t1}`}${balanceOf(1, row)}`;
        lines.push({ type: 'header', level: 1, cells, style: { background: 'wheat', fontWeight: 700 } });
        addNotes(1, row);
      }
    }
    if (groups[1]) {
      const t2 = val(1);
      if (open2) {
        prev[1] = t2;
        const cells = blank();
        cells[0] = `${displays[1] || ''} - ${t2}${balanceOf(2, row)}`;
        lines.push({ type: 'header', level: 2, cells, firstCellStyle: { background: 'beige' } });
        addNotes(2, row);
        open2 = false;
      }
    }
    if (groups[2]) {
      const t3 = val(2);
      if (open3) {
        prev[2] = t3;
        const cells = blank();
        cells[0] = `${displays[2] || ''} - ${t3}`;
        lines.push({ type: 'header', level: 3, cells, style: { background: 'aqua', fontWeight: 700 } });
        open3 = false;
      }
    }

    counts[0] += 1;
    counts[1] += 1;
    const cells = columns.map((c) => {
      if (first === 1 || c.mode === 'D') return cellText(c, row[c.field]);
      return '';
    });
    // a report can colour its own rows (2B Matching: matched green, not matched red, missing in books yellow)
    lines.push({ type: 'detail', cells, row, ...(row.__style ? { style: row.__style } : {}) });
    columns.forEach((c, i) => {
      if (c.kind !== 'N' || !c.total) return;
      if (row.__noTotal) return; // a summary row of the report itself (a ledger's CLOSING BALANCE): shown, not added again
      if ((c.mode === 'S' && first === 1) || c.mode === 'D') {
        const v = Number(row[c.field] || 0);
        for (let k = 0; k < 4; k += 1) acc[k][i] += v;
      }
    });
  });

  if (rows.length) {
    if (groups[2]) totalLine(`${displays[2] || ''}-TOTAL`, acc[3], 0, { background: 'aqua', fontWeight: 700 }, 3);
    if (groups[1]) totalLine(`${displays[1] || ''}-TOTAL`, acc[2], 0, { background: 'peachpuff', fontWeight: 700 }, 2);
    // a report with no group column has no group total line (only GRAND TOTAL)
    if (groups[0] !== undefined) totalLine(`${displays[0] || ''}-TOTAL`, acc[1], counts[0], { color: 'green' }, 1);
    totalLine('GRAND TOTAL', acc[0], counts[1], { fontWeight: 700 }, 0, 'grand');
  } else {
    // JSM still draws the group total and GRAND TOTAL lines (all zero) on an empty report.
    if (groups[0] !== undefined) totalLine(`${displays[0] || ''}-TOTAL`, acc[1], 0, { color: 'green' }, 1);
    totalLine('GRAND TOTAL', acc[0], 0, { fontWeight: 700 }, 0, 'grand');
  }
  // Trial Balance (Single, no group total) prints its heads without a total line under each one, and a
  // Diff.Amt line under the grand total when the two sides differ.
  const out = lines.filter((l) => !(grid.hideGroupTotals && l.type === 'total') && !(grid.hideGrandTotal && l.type === 'grand'));
  // "Linning Party Total" / "Linning Per Record": a rule above and below each total, and under every line
  if (grid.lining) for (const l of out) if (l.type === 'total' || l.type === 'grand') l.style = { ...l.style, borderTop: '1.5px solid #000', borderBottom: '1.5px solid #000' };
  if (grid.recordLines) for (const l of out) if (l.type === 'detail') l.style = { ...l.style, borderBottom: '1px solid #000' };
  for (const f of grid.footerLines || []) {
    const cells = blank();
    cells[0] = f.label;
    columns.forEach((c, i) => {
      const v = f.values?.[c.field];
      if (i && v !== undefined && v !== null && v !== '') cells[i] = formatNumber(v, c.dec ?? 2);
    });
    out.push({ type: 'grand', cells, style: { fontWeight: 700, color: '#b91c1c' } });
  }
  return out;
}
