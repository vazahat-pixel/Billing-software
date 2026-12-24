/**
 * JSM's report Find box (Frm_FindBox.FindValue, opened by typing on any grid report): Enter looks for the
 * typed text in the shown cells — row by row from the top, every column left to right, case-insensitive
 * "contains" — and puts the cursor on the first cell that has it. The box stays open: the next Enter goes on
 * from just after that cell, so each Enter moves further DOWN the report (headings and totals are rows too).
 * Changing the text starts again from the top. Rows are never filtered out.
 *
 * @param {Array<Array<unknown>>} cells  the shown grid, one array of cell values per row
 * @param {string} query
 * @param {{row:number,col:number}|null} from  the last cell found (null = start at the top)
 * @returns {{row:number,col:number}|null}  the next cell after `from`, or null when there is none below
 */
export function findNextCell(cells, query, from = null) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q || !Array.isArray(cells)) return null;
  let r = from ? from.row : 0;
  let c = from ? from.col + 1 : 0;
  for (; r < cells.length; r += 1, c = 0) {
    const row = cells[r] || [];
    for (; c < row.length; c += 1) {
      const v = row[c];
      if (v == null || typeof v === 'object') continue;
      if (String(v).trim().toLowerCase().includes(q)) return { row: r, col: c };
    }
  }
  return null;
}

/** The text of every body row of a rendered table, for findNextCell (skipping a row-marker first column). */
export function tableCells(tbody, { skipFirst = false } = {}) {
  if (!tbody) return [];
  return Array.from(tbody.rows || []).map((tr) => {
    const tds = Array.from(tr.cells || []).map((td) => td.textContent || '');
    return skipFirst ? tds.slice(1) : tds;
  });
}
