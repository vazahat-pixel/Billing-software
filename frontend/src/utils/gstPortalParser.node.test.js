import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseGstr1Json, parseGstr1Excel, parseGstr2bExcel } from './gstPortalParser.js';

test('parseGstr1Json extracts B2B and CDNR invoices with tax sums', () => {
  const sample = {
    b2b: [{
      ctin: '24AAAAA0000A1Z5',
      inv: [{ inum: 'INV-1', idt: '05-05-2026', val: 1050, itms: [{ itm_det: { rt: 5, txval: 1000, iamt: 0, camt: 25, samt: 25 } }] }],
    }],
    cdnr: [{
      ctin: '24AAAAA0000A1Z5',
      nt: [{ nt_num: 'CN-1', nt_dt: '10-05-2026', val: 105, itms: [{ itm_det: { rt: 5, txval: 100, iamt: 0, camt: 2.5, samt: 2.5 } }] }],
    }],
  };
  const rows = parseGstr1Json(JSON.stringify(sample));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].INV_NO, 'INV-1');
  assert.equal(rows[0].INV_DT, '2026-05-05');
  assert.equal(rows[0].CGST, 25);
  assert.equal(rows[1].SL_TYPE, 'CDNR');
});

test('parseGstr1Excel and parseGstr2bExcel parse standard portal workbook sheets', () => {
  const wb1 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb1, XLSX.utils.aoa_to_sheet([
    ['Title'], [], [], ['GSTIN/UIN of Recipient', 'Receiver Name', 'Invoice Number', 'Invoice date', 'Invoice Value', 'Rate', 'Taxable Value'],
    ['24AAAAA0000A1Z5', 'Buyer', 'S-10', '01-06-2026', 1050, 5, 1000],
  ]), 'b2b, sez, de');
  const buf1 = XLSX.write(wb1, { type: 'buffer', bookType: 'xlsx' });
  const r1 = parseGstr1Excel(buf1);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].INV_NO, 'S-10');
  assert.equal(r1[0].TAX_AMT, 1000);

  const wb2 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb2, XLSX.utils.aoa_to_sheet([
    [], [], ['GSTIN of supplier', 'Trade/Legal name', 'Invoice number', 'Invoice Date', 'Invoice Value', 'Rate', 'Taxable Value', 'Integrated Tax', 'Central Tax', 'State/UT Tax'],
    ['24BBBBB1111B1Z2', 'Mill Co', 'M-5', '02/06/2026', 2100, 5, 2000, 0, 50, 50],
  ]), 'B2B');
  const buf2 = XLSX.write(wb2, { type: 'buffer', bookType: 'xlsx' });
  const r2 = parseGstr2bExcel(buf2);
  assert.equal(r2.length, 1);
  assert.equal(r2[0].XINV_NO, 'PU-M-5');
  assert.equal(r2[0].CGST, 50);
});


test('parseGstr2bExcel reads the GST portal GSTR-2B file: two-row header, credit notes in minus, NA reduction columns ignored', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Goods and Services Tax  - GSTR-2B'], [], [], ['Taxable inward supplies received from registered persons'],
    ['GSTIN of supplier', 'Trade/Legal name', 'Invoice Details', '', '', '', 'Place of supply', 'Supply Attract Reverse Charge', 'Taxable Value (₹)', 'Tax Amount', '', '', ''],
    ['', '', 'Invoice number', 'Invoice type', 'Invoice Date', 'Invoice Value(₹)', '', '', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)'],
    ['24AAJCS4518F1ZG', 'SHREEBHAV', '770/26-27', 'Regular', '06/10/2026', 55322, 'Gujarat', 'No', 52688, 0, 1317, 1317, 0],
  ]), 'B2B');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Goods and Services Tax  - GSTR-2B'], [], [], ['Debit/Credit notes (Original)'],
    ['GSTIN of supplier', 'Trade/Legal name', 'Credit note/Debit note details', '', '', '', '', 'Place of supply', 'Supply Attract Reverse Charge', 'Taxable Value (₹)', 'Tax Amount', '', '', '', 'Whether ITC to be reduced', 'Amount declared by taxpayer for ITC reduction', '', '', ''],
    ['', '', 'Note number', 'Note type', 'Note Supply type', 'Note date', 'Note Value (₹)', '', '', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)', '', 'Integrated Tax(₹)', 'Central Tax(₹)', 'State/UT Tax(₹)', 'Cess(₹)'],
    ['24AAGCS9570A1ZF', 'SNEHA', '2120', 'Credit Note', 'Regular', '27/10/2026', 3794, 'Gujarat', 'No', 3613, 0, 90.33, 90.33, 0, 'NA', 'NA', 'NA', 'NA', 'NA'],
    ['24AAGCS9570A1ZF', 'SNEHA', 'DN-7', 'Debit Note', 'Regular', '28/10/2026', 105, 'Gujarat', 'No', 100, 0, 2.5, 2.5, 0, 'NA', 'NA', 'NA', 'NA', 'NA'],
  ]), 'B2B-CDNR');
  const rows = parseGstr2bExcel(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  assert.equal(rows.length, 3);
  const inv = rows.find((r) => r.INV_NO === '770/26-27');
  assert.deepEqual([inv.INV_DT, inv.INV_AMT, inv.TAX_AMT, inv.CGST, inv.XINV_NO], ['2026-10-06', 55322, 52688, 1317, 'PU-770/26-27']);
  const cn = rows.find((r) => r.INV_NO === '2120');
  assert.deepEqual([cn.SL_TYPE, cn.XINV_NO, cn.INV_AMT, cn.TAX_AMT, cn.CGST, cn.SGST], ['CDNR', 'DN-2120', -3794, -3613, -90.33, -90.33]);
  const dn = rows.find((r) => r.INV_NO === 'DN-7');
  assert.deepEqual([dn.INV_AMT, dn.CGST], [105, 2.5]);
});
