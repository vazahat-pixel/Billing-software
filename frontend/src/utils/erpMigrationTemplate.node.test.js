import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseErpWorkbook } from './erpMigrationTemplate.js';

test('the workbook is read as Excel shows it: row numbers, % cells, error cells', async () => {
  const ws = XLSX.utils.aoa_to_sheet([['Bill No *', 'GST %', 'Rate *'], ['S1', 0.05, 10], [], ['S2', 5, 10]]);
  ws.B2.z = '0%';
  ws.C4 = { t: 'e', v: 0x17, w: '#REF!' };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sales');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x'], ['help']]), 'Instructions');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const { sheets, sheetStats } = await parseErpWorkbook({ arrayBuffer: async () => buf });
  assert.deepEqual(sheetStats, [{ name: 'Sales', count: 2 }]);
  assert.deepEqual(sheets.Sales.map((r) => [r.__row, r['Bill No *'], r['GST %'], r['Rate *']]), [[2, 'S1', 5, 10], [4, 'S2', 5, '#REF!']]);
});
