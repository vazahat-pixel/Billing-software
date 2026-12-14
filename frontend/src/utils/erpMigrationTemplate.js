import * as XLSX from 'xlsx';

/**
 * Generates and downloads the standardized Multi-Sheet ERP Migration Excel Template.
 * Designed so data from any ERP (Tally, Busy, Marg, Miracle, Vyapar, Excel) maps
 * cleanly into balanced ledgers, GST returns, stock lots, and bill-by-bill outstanding.
 */
export function downloadFullErpTemplate(companyName = 'My Company Pvt Ltd') {
  const wb = XLSX.utils.book_new();

  const instructions = [
    { Step: '1. Overview', Details: 'Fill your old software (Tally / Busy / Marg / Vyapar / Excel) data in these sheets and delete the sample rows before importing.' },
    { Step: '2. Blank Company, One Year', Details: 'Import into a NEW company with no bills/vouchers yet, and ONE financial year at a time: the year on the Company sheet. Every bill and voucher date must be inside it. Last year\'s unpaid bills go in Opening_Bills. Keep the sheet names as they are.' },
    { Step: '3. Dates And Numbers', Details: 'Dates: DD/MM/YYYY (01/04/2026), YYYY-MM-DD, 1-Apr-2026 or Excel date cells; never month first. A cell that is not a date or number stops the import, and the sheet and row are shown.' },
    { Step: '4. Accounts Sheet', Details: 'Add every Party (Sundry Debtors / Sundry Creditors / Process / Job Work / Broker) and Ledger (Bank, Cash, Capital, Expenses, Duties & Taxes, Fixed Assets). Each account once only. Opening Dr and Cr totals should match, except for your opening stock.' },
    { Step: '5. Opening_Bills Sheet', Details: 'Add last financial year pending/unpaid bills for bill-by-bill Outstanding. Do NOT post them to current year ledger — their balance is already included in Accounts Opening Balance.' },
    { Step: '6. Sales & Purchase', Details: 'One row per item line. For a bill with many items repeat Bill No, Bill Date, Party and Book on every row; Bill Taxable / CGST / SGST / IGST / Bill Net go on the first row. The figures must add up to Bill Net (a difference over 5 rupees stops the import); extra charges or bill discount go in Other Add/Less. B2B or B2C comes from the customer\'s GSTIN.' },
    { Step: '7. Vouchers Sheet', Details: 'Cash/Bank Receipts and Payments. For many bills in one voucher repeat Voucher No, Date, Book and Party on every row and fill Bill Adjust Amt on each. Leave Bill No blank or "ON ACCOUNT" for an advance. TDS on a purchase goes in the TDS column here; TDS on a mill/job bill goes in Mill_Job, not here.' },
    { Step: '8. Journal_Contra Sheet', Details: 'General Journal entries, Contra transfers (Bank <-> Cash), Depreciation, Expenses. Every Voucher No MUST have Debit total = Credit total.' },
    { Step: '9. Notes_Returns Sheet', Details: 'Sales Returns, Purchase Returns, Credit Notes, Debit Notes. Type: Sales Return | Purchase Return | Sales Credit Note | Sales Debit Note | Purchase Credit Note | Purchase Debit Note. Original Bill No adjusts it against that bill. Only a Sales Return changes the stock.' },
    { Step: '10. Mill_Job Sheet', Details: 'Textile Mill Process Issues/Receipts & Jobwork Issues/Receipts. Receive rows carry the same Challan No, Party and Item Name as the issue row. Bill No and charges on Receive rows post the bill + TDS; if one bill covers many challans repeat the Bill No and write each row\'s own share of the charges.' },
    { Step: 'Group Values (Accounts)', Details: 'Sundry Debtors | Sundry Creditors | Process / Mill Party | Job Work Party | Broker | Bank Account | Cash In Hand | Capital | Reserves & Surplus | Secured Loans | Unsecured Loans | Duties & Taxes | Provisions | Current Liabilities | Fixed Assets | Investments | Deposits | Loans & Advances (Asset) | Stock-in-Hand | Current Assets | Direct Income | Indirect Income | Direct Expense | Indirect Expense' },
  ];

  const company = [
    { 'Company Name': companyName, 'FY From': '2026-04-01', 'FY To': '2027-03-31', 'Short Code': '26-27' },
  ];

  const accounts = [
    { 'Account Name *': 'ABC TEXTILE TRADERS', 'Group *': 'Sundry Debtors', 'Is Book': 'No', 'Opening Balance': 25000, 'Dr / Cr': 'Dr', GSTIN: '24AABCA1234F1Z5', PAN: 'AABCA1234F', Mobile: '9876543210', Email: '', Address: 'Ring Road, Textile Market', 'City / Station': 'Surat', State: 'Gujarat', 'State Code': 24, Broker: 'RAMESH BROKER', Transport: 'DELUXE ROADLINES', 'Due Days': 30, 'TDS %': 0, 'TCS %': 0, 'MSME Type': 'None', 'Bank Name': '', 'Account No': '' },
    { 'Account Name *': 'SHREE GREY MILLS', 'Group *': 'Sundry Creditors', 'Is Book': 'No', 'Opening Balance': 40000, 'Dr / Cr': 'Cr', GSTIN: '24AABCS5678K1Z2', PAN: 'AABCS5678K', Mobile: '9825012345', Email: '', Address: 'Pandesara GIDC', 'City / Station': 'Surat', State: 'Gujarat', 'State Code': 24, Broker: '', Transport: '', 'Due Days': 45, 'TDS %': 0, 'TCS %': 0, 'MSME Type': 'Micro', 'Bank Name': 'HDFC BANK', 'Account No': '502000123456' },
    { 'Account Name *': 'LAXMI DYEING & PRINTING', 'Group *': 'Process / Mill Party', 'Is Book': 'No', 'Opening Balance': 0, 'Dr / Cr': 'Cr', GSTIN: '24AABCL9988M1Z1', PAN: 'AABCL9988M', Mobile: '9825099887', Email: '', Address: 'Sachin GIDC', 'City / Station': 'Surat', State: 'Gujarat', 'State Code': 24, Broker: '', Transport: '', 'Due Days': 30, 'TDS %': 1, 'TCS %': 0, 'MSME Type': 'None', 'Bank Name': '', 'Account No': '' },
    { 'Account Name *': 'RAMESH BROKER', 'Group *': 'Broker', 'Is Book': 'No', 'Opening Balance': 0, 'Dr / Cr': 'Cr', GSTIN: '', PAN: '', Mobile: '9898011223', Email: '', Address: '', 'City / Station': 'Surat', State: 'Gujarat', 'State Code': 24, Broker: '', Transport: '', 'Due Days': 0, 'TDS %': 0, 'TCS %': 0, 'MSME Type': 'None', 'Bank Name': '', 'Account No': '' },
    { 'Account Name *': 'HDFC BANK CURRENT', 'Group *': 'Bank Account', 'Is Book': 'Bank', 'Opening Balance': 150000, 'Dr / Cr': 'Dr', GSTIN: '', PAN: '', Mobile: '', Email: '', Address: '', 'City / Station': 'Surat', State: 'Gujarat', 'State Code': 24, Broker: '', Transport: '', 'Due Days': 0, 'TDS %': 0, 'TCS %': 0, 'MSME Type': 'None', 'Bank Name': 'HDFC BANK', 'Account No': '502000999888' },
    { 'Account Name *': 'CASH IN HAND', 'Group *': 'Cash In Hand', 'Is Book': 'Cash', 'Opening Balance': 25000, 'Dr / Cr': 'Dr', GSTIN: '', PAN: '', Mobile: '', Email: '', Address: '', 'City / Station': '', State: '', 'State Code': 0, Broker: '', Transport: '', 'Due Days': 0, 'TDS %': 0, 'TCS %': 0, 'MSME Type': 'None', 'Bank Name': '', 'Account No': '' },
    { 'Account Name *': 'PARTNER CAPITAL A/C', 'Group *': 'Capital', 'Is Book': 'No', 'Opening Balance': 160000, 'Dr / Cr': 'Cr', GSTIN: '', PAN: '', Mobile: '', Email: '', Address: '', 'City / Station': '', State: '', 'State Code': 0, Broker: '', Transport: '', 'Due Days': 0, 'TDS %': 0, 'TCS %': 0, 'MSME Type': 'None', 'Bank Name': '', 'Account No': '' },
  ];

  const items = [
    { 'Item Name *': 'MICRO PRINT 44', 'Item Code': 'MP44', Category: 'Finished', Unit: 'MTRS', 'HSN Code': '5407', 'GST %': 5, 'Purchase Rate': 42, 'Sales Rate': 58, MRP: 0, Cut: 100, Fold: 98, 'Finish Opening Qty': 1200, 'Finish Opening Pcs': 12, 'Finish Opening Rate': 45, 'Grey Opening Qty': 0, 'Grey Opening Pcs': 0, 'Grey Opening Rate': 0, 'Mill Opening Qty': 0, 'Mill Opening Pcs': 0 },
    { 'Item Name *': 'GREY ROTO 50', 'Item Code': 'GR50', Category: 'Grey', Unit: 'MTRS', 'HSN Code': '5407', 'GST %': 5, 'Purchase Rate': 30, 'Sales Rate': 36, MRP: 0, Cut: 100, Fold: 100, 'Finish Opening Qty': 0, 'Finish Opening Pcs': 0, 'Finish Opening Rate': 0, 'Grey Opening Qty': 800, 'Grey Opening Pcs': 8, 'Grey Opening Rate': 30, 'Mill Opening Qty': 0, 'Mill Opening Pcs': 0 },
  ];

  const openingBills = [
    { 'Type *': 'Sales', 'Party Name *': 'ABC TEXTILE TRADERS', 'Bill No *': 'INV-OLD-101', 'Bill Date *': '2026-03-18', 'Book Name': 'SALES ACCOUNT', 'Taxable Amount': 23809.52, CGST: 595.24, SGST: 595.24, IGST: 0, 'Bill Amount *': 25000, 'Pending Amount *': 25000 },
    { 'Type *': 'Purchase', 'Party Name *': 'SHREE GREY MILLS', 'Bill No *': 'SGM-88', 'Bill Date *': '2026-03-22', 'Book Name': 'PURCHASE ACCOUNT', 'Taxable Amount': 38095.24, CGST: 952.38, SGST: 952.38, IGST: 0, 'Bill Amount *': 40000, 'Pending Amount *': 40000 },
  ];

  const sales = [
    { 'Bill No *': 'S-001', 'Bill Date *': '2026-04-10', 'Customer Name *': 'ABC TEXTILE TRADERS', 'Book Name': 'SALES ACCOUNT', 'Invoice Type': 'IN STATE', 'Item Name': 'MICRO PRINT 44', Unit: 'MTRS', SGC: 'Finished', 'Lot No': 'L-10', Pcs: 5, 'Qty / Mtrs *': 500, Kgs: 0, 'Rate *': 60, 'Discount Amt': 0, 'GST %': 5, 'Item Taxable': 30000, 'GST Amt': 1500, 'Bill Taxable': 30000, CGST: 750, SGST: 750, IGST: 0, 'Round Off': 0, 'TCS Amt': 0, 'Other Add/Less (+/-)': 0, 'Bill Net *': 31500, Broker: 'RAMESH BROKER', Transport: 'DELUXE ROADLINES', Station: 'Surat', 'LR No': 'LR-501', 'LR Date': '2026-04-10', 'Challan No': 'CH-01', 'Order No': '', 'E-Way No': '', 'Due Days': 30 },
  ];

  const purchase = [
    { 'Serial / Entry No': 1, 'Supplier Bill No *': 'SGM-001', 'Bill Date *': '2026-04-05', 'Supplier Name *': 'SHREE GREY MILLS', 'Book Name': 'PURCHASE ACCOUNT', 'Portal Bill No (2B)': 'SGM-001', 'Purchase Type': 'IN STATE', 'Item Name': 'GREY ROTO 50', Unit: 'MTRS', SGC: 'Grey', 'Lot No': 'LOT-G1', Pcs: 10, 'Qty / Mtrs *': 1000, Kgs: 0, 'Rate *': 30, 'Discount Amt': 0, 'GST %': 5, 'Item Taxable': 30000, 'GST Amt': 1500, 'Bill Taxable': 30000, CGST: 750, SGST: 750, IGST: 0, 'Round Off': 0, 'TDS Amt': 0, 'TCS Amt': 0, 'Other Add/Less (+/-)': 0, 'Reverse Charge': 'No', 'ITC Eligibility': 'Eligible', 'Bill Net *': 31500, 'Challan No': '', 'LR No': '' },
  ];

  const vouchers = [
    { 'Voucher No *': 'REC-001', 'Date *': '2026-04-20', 'Type *': 'Receipt', 'Book Name *': 'HDFC BANK CURRENT', 'Party Name *': 'ABC TEXTILE TRADERS', Mode: 'NEFT', 'Cheque No': '', 'Cheque Date': '', 'Amount *': 20000, 'Bill No': 'INV-OLD-101', 'Bill Type': 'Opening', 'Bill Adjust Amt': 20000, Discount: 0, TDS: 0, Narration: 'Part receipt against old bill' },
    { 'Voucher No *': 'PAY-001', 'Date *': '2026-04-22', 'Type *': 'Payment', 'Book Name *': 'HDFC BANK CURRENT', 'Party Name *': 'SHREE GREY MILLS', Mode: 'NEFT', 'Cheque No': '', 'Cheque Date': '', 'Amount *': 31500, 'Bill No': 'SGM-001', 'Bill Type': 'Purchase', 'Bill Adjust Amt': 31500, Discount: 0, TDS: 0, Narration: 'Full payment for SGM-001' },
  ];

  const journalContra = [
    { 'Voucher No *': 'JV-001', 'Date *': '2026-04-30', 'Account Name *': 'OFFICE RENT EXPENSE', 'Dr / Cr *': 'Dr', 'Amount *': 10000, Narration: 'April Shop Rent' },
    { 'Voucher No *': 'JV-001', 'Date *': '2026-04-30', 'Account Name *': 'CASH IN HAND', 'Dr / Cr *': 'Cr', 'Amount *': 10000, Narration: 'April Shop Rent' },
  ];

  const notesReturns = [
    { 'Type *': 'Sales Credit Note', 'Note / Return No *': 'CN-001', 'Date *': '2026-04-25', 'Party Name *': 'ABC TEXTILE TRADERS', 'Original Bill No': 'S-001', 'Portal Bill No': 'CN-001', 'Item Name': '', Pcs: 0, Qty: 0, Rate: 0, 'Taxable *': 1000, CGST: 25, SGST: 25, IGST: 0, TDS: 0, 'Round Off': 0, 'Net Amount *': 1050, Reason: 'Rate difference', HSN: '5407', 'Income/Expense Ledger': 'SALES RETURN BOOK', Narration: 'Rate diff credit note' },
  ];

  const millJob = [
    { 'Type *': 'Mill Issue', 'Challan No *': 'ML-101', 'Date *': '2026-04-08', 'Party Name *': 'LAXMI DYEING & PRINTING', 'Item Name *': 'GREY ROTO 50', 'Finished Item Name': '', 'Lot No': 'LOT-G1', 'Purchase Bill No': 'SGM-001', Pcs: 10, 'Qty / Mtrs *': 1000, Kgs: 0, 'Purchase Rate': 30, 'Job Rate': 12, 'Shortage Qty': 0, 'Plain Qty': 0, 'Short Pcs': 0, 'Bill No': '', 'Bill Date': '', 'Portal Bill No (2B)': '', 'Taxable Charges': 0, CGST: 0, SGST: 0, IGST: 0, 'TDS Amt': 0, 'Round Off': 0, 'Net Bill Amt': 0, Narration: 'Issued for dyeing' },
    { 'Type *': 'Mill Receive', 'Challan No *': 'ML-101', 'Date *': '2026-04-18', 'Party Name *': 'LAXMI DYEING & PRINTING', 'Item Name *': 'GREY ROTO 50', 'Finished Item Name': 'MICRO PRINT 44', 'Lot No': 'LOT-G1', 'Purchase Bill No': '', Pcs: 10, 'Qty / Mtrs *': 960, Kgs: 0, 'Purchase Rate': 30, 'Job Rate': 12, 'Shortage Qty': 40, 'Plain Qty': 0, 'Short Pcs': 0, 'Bill No': 'LDP-55', 'Bill Date': '2026-04-18', 'Portal Bill No (2B)': 'LDP-55', 'Taxable Charges': 11520, CGST: 288, SGST: 288, IGST: 0, 'TDS Amt': 115, 'Round Off': 0, 'Net Bill Amt': 12096, Narration: 'Received dyed finish goods' },
  ];

  const append = (name, rows) => {
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = Object.keys(rows[0] || {}).map((k) => ({ wch: Math.max(k.length + 3, 14) }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };

  append('Instructions', instructions);
  append('Company', company);
  append('Accounts', accounts);
  append('Items', items);
  append('Opening_Bills', openingBills);
  append('Sales', sales);
  append('Purchase', purchase);
  append('Vouchers', vouchers);
  append('Journal_Contra', journalContra);
  append('Notes_Returns', notesReturns);
  append('Mill_Job', millJob);

  XLSX.writeFile(wb, 'Full_ERP_Migration_Template.xlsx');
}

/**
 * Parse a multi-sheet .xlsx / .xls workbook into plain sheet objects suitable for chunked upload.
 */
export async function parseErpWorkbook(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', raw: true });
  const sheets = {};
  const sheetStats = [];
  for (const name of wb.SheetNames) {
    if (/instruction|read ?me|guide/i.test(name)) continue;
    const ws = wb.Sheets[name];
    for (const ref of Object.keys(ws)) {
      const c = ws[ref];
      if (ref[0] === '!' || !c) continue;
      if (c.t === 'e') ws[ref] = { t: 's', v: c.w || '#ERROR' }; // #REF!, #N/A: say so, do not read as blank
      else if (c.t === 'n' && /%$/.test(c.w || '')) c.v = Math.round(c.v * 1e6) / 1e4; // a cell shown as 5% holds 0.05
    }
    const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
    const cleanRows = rows.filter((r) => Object.values(r).some((v) => v !== '' && v !== null && v !== undefined));
    for (const r of cleanRows) r.__row = r.__rowNum__ + 1; // the row number Excel shows, for messages
    if (cleanRows.length > 0) {
      sheets[name] = cleanRows;
      sheetStats.push({ name, count: cleanRows.length });
    }
  }
  return { sheets, sheetStats };
}
