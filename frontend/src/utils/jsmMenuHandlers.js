/**
 * Which screen each of JSM's own menu entries opens in this software.
 *
 * Keyed by the JSM form the entry points at (blueprint/menu.json), never by its label — several
 * entries share a label ("Summary", "Detail") and a few share a form, so the form plus, where it
 * matters, the entry's full path is the only unambiguous key.
 *
 * Anything absent from here is a JSM entry this software has no screen for yet: the menu still
 * shows it, in JSM's own place and wording, marked as not available.
 */

/** JSM form -> how this software opens it. */
export const FORM_HANDLERS = {
  // --- JSM-identical report screens (jsm/reports/*) ---------------------------------------
  Rpt_Jsm_Purchase: { id: 'purchase-summary', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Purchase' },
  Rpt_Jsm_Sales_Return: { id: 'sales-return-summary', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Sales_Return' },
  Rpt_Jsm_Purchase_Return: { id: 'purchase-return-summary', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Purchase_Return' },
  Rpt_Jsm_Sales: { id: 'old-sales-summary', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Sales' },
  Rpt_Jsm_Sales_ItemSummary: { id: 'sales-item-wise', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Sales_ItemSummary' },
  Rpt_Jsm_Purchase_ItemSummary: { id: 'purchase-item-wise', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Purchase_ItemSummary' },
  Rpt_Sales_Haste: { id: 'sales-haste', external: 'jsmReport', jsmForm: 'Rpt_Sales_Haste' },
  Rpt_Process_Issue_Report: { id: 'process-send', external: 'jsmReport', jsmForm: 'Rpt_Process_Issue_Report' },
  Rpt_Job_IssueReport: { id: 'jw-send', external: 'jsmReport', jsmForm: 'Rpt_Job_IssueReport' },
  Rpt_Process_Receipt_Detail: { id: 'process-rec-detail', external: 'jsmReport', jsmForm: 'Rpt_Process_Receipt_Detail' },
  Rpt_Process_Receipt_Summary: { id: 'process-rec-summary', external: 'jsmReport', jsmForm: 'Rpt_Process_Receipt_Summary' },
  Rpt_JobWork_Receipt_Detail: { id: 'jw-rec-detail', external: 'jsmReport', jsmForm: 'Rpt_JobWork_Receipt_Detail' },
  Rpt_JobWork_Receipt_Summary: { id: 'jw-rec-summary', external: 'jsmReport', jsmForm: 'Rpt_JobWork_Receipt_Summary' },
  Rpt_Process_Stock_New_Gst: { id: 'process-stock', external: 'jsmReport', jsmForm: 'Rpt_Process_Stock_New_Gst' },
  Rpt_JobWork_Stock_Report: { id: 'jw-stock', external: 'jsmReport', jsmForm: 'Rpt_JobWork_Stock_Report' },
  Rpt_Trail_Bal_101: { id: 'final-tb', external: 'jsmReport', jsmForm: 'Rpt_Trail_Bal_101' },
  A_Final_ProfitAndLoss: { id: 'final-pl', external: 'jsmReport', jsmForm: 'A_Final_ProfitAndLoss' },
  A_Final_BalanceSheet: { id: 'final-bs', external: 'jsmReport', jsmForm: 'A_Final_BalanceSheet' },
  A_AccountLedgerSingleSide: { id: 'fas-ledger', external: 'jsmReport', jsmForm: 'A_AccountLedgerSingleSide' },
  Rpt_cashbank1: { id: 'fas-cashbook', external: 'jsmReport', jsmForm: 'Rpt_cashbank1' },
  Rpt_Jsm_Os_Sales: { id: 'os-debitors', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Sales' },
  Rpt_Jsm_Os_Purchase: { id: 'os-creditors', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Purchase' },
  Rpt_Jsm_Os_Process: { id: 'os-process', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Process' },
  Rpt_Jsm_Os_Jobwork: { id: 'os-jobwork', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Jobwork' },
  Rpt_Jsm_Os_Sales_AgeAnalysis: { id: 'os-debitors-age', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Sales_AgeAnalysis' },
  Rpt_Jsm_Os_Purchase_AgeAnalysis: { id: 'os-creditors-age', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Purchase_AgeAnalysis' },
  Rpt_Jsm_Os_Process_AgeAnalysis: { id: 'os-process-age', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Process_AgeAnalysis' },
  Rpt_Jsm_Os_Jobwork_AgeAnalysis: { id: 'os-jobwork-age', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Jobwork_AgeAnalysis' },

  // --- this software's own screens, on the JSM entry they correspond to -------------------
  // GST: one screen of ours covers a whole JSM folder (its Excel versions, its matching
  // variants), so it is attached to the entry that folder opens on today.
  Gstr_3B_TextNew_Monthly: { id: 'gst-3b', external: 'jsmReport', jsmForm: 'Gstr_3B_TextNew_Monthly' },
  Stp_Gst_OutWrad_ErrorCheck: { id: 'gst-gstr1-err', external: 'jsmReport', jsmForm: 'Stp_Gst_OutWrad_ErrorCheck' },
  Rpt_Jsm_GSTR1_3_2_2: { id: 'gst-gstr1', external: 'jsmGstr1', jsmForm: 'Rpt_Jsm_GSTR1_3_2_2' },
  Rpt_Match2B_Report_Tejas: { id: 'gst-matching', external: 'jsmReport', jsmForm: 'Rpt_Match2B_Report_Tejas' },
  A_Gstr2_Purchase_All: { id: 'gst-gstr2-all-inward', external: 'jsmReport', jsmForm: 'A_Gstr2_PurchaseSummary#All' },
  Stp_Gst_Inward_ErrorCheck: { id: 'gst-gstr2-err', external: 'jsmReport', jsmForm: 'Stp_Gst_Inward_ErrorCheck' },
  Rpt_Jsm_GSTR2_AllExcel: { id: 'gst-gstr2-excel', external: 'jsmGstr1', jsmForm: 'Rpt_Jsm_GSTR2_AllExcel' },
  Rpt_Match2A: { id: 'gst-gstr2', external: 'jsmReport', jsmForm: 'Rpt_Match2A' },
  Rpt_Jsm_GSTR9_New: { id: 'gst-gstr9', external: 'jsmReport', jsmForm: 'Rpt_Jsm_GSTR9_New' },
  Gstr_3B_Detail_Inward_Outwardard_supply: { id: 'gst-3b-detail', external: 'jsmReport', jsmForm: 'Gstr_3B_Detail_Inward_Outwardard_supply' },
  Rpt_Jsm_GSTR1_Old2_0_GovAllExcel: { id: 'gst-gstr1-v20', external: 'jsmGstr1', jsmForm: 'Rpt_Jsm_GSTR1_Old2_0_GovAllExcel' },
  Rpt_Jsm_GSTR1_1_8_GovAllExcel: { id: 'gst-gstr1-v19', external: 'jsmGstr1', jsmForm: 'Rpt_Jsm_GSTR1_1_8_GovAllExcel' },
  Rpt_Jsm_GSTR1_7_GovAllExcel: { id: 'gst-gstr1-v17', external: 'jsmGstr1', jsmForm: 'Rpt_Jsm_GSTR1_7_GovAllExcel' },
  Rpt_Jsm_Gstr1_Match: { id: 'gst-match-gstr1', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Gstr1_Match' },
  Rpt_Match4A_Report_New: { id: 'gst-match-4a', external: 'jsmReport', jsmForm: 'Rpt_Match4A_Report_New' },
  Rpt_Match2B_Report: { id: 'gst-match-2b-old', external: 'jsmReport', jsmForm: 'Rpt_Match2B_Report' },
  Rpt_Jsm_GSTR1_Json_Match: { id: 'gst-match-json', external: 'jsmReport', jsmForm: 'Rpt_Jsm_GSTR1_Json_Match' },
  Rpt_Match2B_x1_ReportNew: { id: 'gst-45-2b', external: 'jsmReport', jsmForm: 'Rpt_Match2B_x1_ReportNew' },
  xOld_Rpt_Jsm_GSTR9_All_Excel_Report: { id: 'gst-gstr9c-old', external: 'jsmReport', jsmForm: 'xOld_Rpt_Jsm_GSTR9_All_Excel_Report' },
  Rpt_Jsm_GSTR9_Excel: { id: 'gst-gstr9-old', external: 'jsmReport', jsmForm: 'Rpt_Jsm_GSTR9_Excel' },
  JS_GSTR1_RPT: { id: 'gst-extra-sales', external: 'jsmReport', jsmForm: 'JS_GSTR1_RPT' },
  JS_GSTR2_RPT: { id: 'gst-extra-purchase', external: 'jsmReport', jsmForm: 'JS_GSTR2_RPT' },
  JS_GSTR3_SMRY: { id: 'gst-extra-summary', external: 'jsmReport', jsmForm: 'JS_GSTR3_SMRY' },
  A_Brokreg_Main_Rpt_Zoom_Column: { id: 'gst-itc04', external: 'jsmReport', jsmForm: 'A_Brokreg_Main_Rpt_Zoom_Column' },
  Eway_Billing_Bulk: { id: 'gst-eway-bulk', external: 'jsmGstr1', jsmForm: 'Eway_Billing_Bulk' },
  A_All_Ewb_Einv_Rpt: { id: 'gst-ewb-status', external: 'jsmReport', jsmForm: 'A_All_Ewb_Einv_Rpt' },
  Gstr_3BB_TextNew_Excel_Monthly: { id: 'gst-ewb-excel', external: 'jsmReport', jsmForm: 'Gstr_3BB_TextNew_Excel_Monthly' },
  Rpt_Jsm_GSTR1_1x_8_GovAllExcel_Old: { id: 'gst-45', external: 'jsmGstr1', jsmForm: 'Rpt_Jsm_GSTR1_1x_8_GovAllExcel_Old' },
  A_Gstr1_SalesInvoiceSummary: { id: 'gst-sales', external: 'jsmReport', jsmForm: 'A_Gstr1_SalesInvoiceSummary' },
  A_Gstr1_SalesInvoiceDetail: { id: 'gst-sales-item', external: 'jsmReport', jsmForm: 'A_Gstr1_SalesInvoiceDetail' },
  A_Gstr1_SalesReturnDetails: { id: 'gst-sales-rtn-item', external: 'jsmReport', jsmForm: 'A_Gstr1_SalesReturnDetails' },
  A_Gstr2_PurchaseDetail: { id: 'gst-purchase-item', external: 'jsmReport', jsmForm: 'A_Gstr2_PurchaseDetail' },
  A_Gstr2_PurchaseReturnDetails: { id: 'gst-purchase-rtn-item', external: 'jsmReport', jsmForm: 'A_Gstr2_PurchaseReturnDetails' },
  A_All_Inward_Supply_Purchase: { id: 'gst-3b-inward', external: 'jsmReport', jsmForm: 'A_All_Inward_Supply_Purchase' },
  A_All_Outward_Supply_Sales: { id: 'gst-3b-outward', external: 'jsmReport', jsmForm: 'A_All_Outward_Supply_Sales' },
  A_Gstr2_PurchaseSummary: { id: 'gst-purchase', external: 'jsmReport', jsmForm: 'A_Gstr2_PurchaseSummary' },
  A_Gstr2_ProcessSummary: { id: 'gst-process', external: 'jsmReport', jsmForm: 'A_Gstr2_ProcessSummary' },
  A_Gstr2_JobWorkReceiptSummary: { id: 'gst-jobwork', external: 'jsmReport', jsmForm: 'A_Gstr2_JobWorkReceiptSummary' },
  Rpt_Journal_Details_Report: { id: 'gst-journal', external: 'jsmReport', jsmForm: 'Rpt_Journal_Details_Report' },
  A_Gstr2_Expense: { id: 'gst-expense', external: 'jsmReport', jsmForm: 'A_Gstr2_Expense' },
  Hsn_Wise_Report_All: { id: 'gst-hub', external: 'jsmReport', jsmForm: 'Hsn_Wise_Report_All' },

  // Stock
  Rpt_Stk_Meter_TanusKgs: { id: 'stock-mts', external: 'jsmReport', jsmForm: 'Rpt_Stk_Meter_TanusKgs' },
  Rpt_Monthly_Stk_Qty_Value_Report: { id: 'stock-kgs', external: 'jsmReport', jsmForm: 'Rpt_Monthly_Stk_Qty_Value_Report' },
  Rpt_Jsm_Stock_Finish_New1: { id: 'inv-finish-shop', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Stock_Finish_New1' },
  Rpt_Stk_Grey_At_Shop: { id: 'stock-grey-shop', external: 'jsmReport', jsmForm: 'Rpt_Stk_Grey_At_Shop' },
  Rpt_Jsm_Stock_Grey_At_Mill: { id: 'inv-grey-mill-1', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Stock_Grey_At_Mill' },
  Rpt1_Stk_Grey_At_Mill: { id: 'stock-grey-mill', external: 'jsmReport', jsmForm: 'Rpt1_Stk_Grey_At_Mill' },
  Rpt_Stk_Acc_Finish_Summary: { id: 'stock-finish-book', external: 'jsmReport', jsmForm: 'Rpt_Stk_Acc_Finish_Summary' },
  Rpt_Stk_Acc_Finish_Summary_Value: { id: 'stock-value', external: 'jsmReport', jsmForm: 'Rpt_Stk_Acc_Finish_Summary_Value' },
  Rpt_Stock_Acc_Finish_Summary: { id: 'stock-finish-excel', external: 'jsmReport', jsmForm: 'Rpt_Stock_Acc_Finish_Summary' },

  // Tds / Tcs
  Rpt_TdsReports: { id: 'tds-head', external: 'jsmReport', jsmForm: 'Rpt_TdsReports' },
  Rpt_Tds2_Prty_Mnth_Wise: { id: 'tds-party', external: 'jsmReport', jsmForm: 'Rpt_Tds2_Prty_Mnth_Wise' },
  Rpt_Tds3_Add_Ackn: { id: 'tds-address', external: 'jsmGstr1', jsmForm: 'Rpt_Tds3_Add_Ackn' },
  Rpt_Tds4_Challan: { id: 'tds-challan', external: 'jsmReport', jsmForm: 'Rpt_Tds4_Challan' },
  Rpt_Tds5_Certi: { id: 'tds-certificate', external: 'jsmReport', jsmForm: 'Rpt_Tds5_Certi' },
  Rpt_Tcs: { id: 'tcs-recpay', external: 'jsmReport', jsmForm: 'Rpt_Tcs' },
  Rpt_TcsReports: { id: 'tcs-sales', external: 'jsmReport', jsmForm: 'Rpt_TcsReports#Sales' },

  // Fas / Final
  A_AccountLedgerDoubleSide: { id: 'fas-ledger-t', external: 'jsmReport', jsmForm: 'A_AccountLedgerDoubleSide_TFormat' },
  Rpt_Above_Below: { id: 'fas-above', external: 'jsmReport', jsmForm: 'Rpt_Above_Below' },
  Rpt_JvBook1: { id: 'fas-voucher', external: 'jsmReport', jsmForm: 'Rpt_JvBook1' },
  Tran_ImportCashBank: { id: 'fas-import-bank', external: 'jsmGstr1', jsmForm: 'Tran_ImportCashBank' },
  Mst1_Check_Diff: { id: 'final-diff-opening', external: 'jsmReport', jsmForm: 'Mst1_Check_Diff' },
  Rpt_Cash_Bank_Finance_Report: { id: 'final-cb-finance', external: 'jsmReport', jsmForm: 'Rpt_Cash_Bank_Finance_Report' },
  Rpt_Jsm_Ledger_os_Diff_Check: { id: 'final-diff-year', external: 'jsmGstr1', jsmForm: 'Rpt_Jsm_Ledger_os_Diff_Check' },
  Rpt_Group_Balance: { id: 'final-group', external: 'jsmReport', jsmForm: 'Rpt_Group_Balance' },
  Rpt_Letter_Pad: { id: 'letter-pad', external: 'jsmGstr1', jsmForm: 'Rpt_Letter_Pad' },

  // Sales / Purchase Summary — the screens on the main menu path, which group on two Order By
  // combos rather than a Category Wise.
  Rpt_SalesRegisterSummary_Report: { id: 'sales-summary', external: 'jsmReport', jsmForm: 'Rpt_SalesRegisterSummary_Report' },
  Rpt_PurchaseRegisterSummary_Report: { id: 'purchase-summary-main', external: 'jsmReport', jsmForm: 'Rpt_PurchaseRegisterSummary_Report' },
  Rpt_SalesRegisterDetailDigital_Report: { id: 'sales-itemdetail', external: 'jsmReport', jsmForm: 'Rpt_SalesRegisterDetailDigital_Report' },
  Rpt_PurchaseRegisterDetail_Report: { id: 'purchase-itemdetail', external: 'jsmReport', jsmForm: 'Rpt_PurchaseRegisterDetail_Report' },

  Rpt_SalesRtnRegisterSummary_Report: { id: 'sales-rtn-summary', external: 'jsmReport', jsmForm: 'Rpt_SalesRtnRegisterSummary_Report' },
  OldRpt_SalesRTNRegisterSummary_Report: { id: 'sales-rtn-summary-new', external: 'jsmReport', jsmForm: 'OldRpt_SalesRTNRegisterSummary_Report' },
  Rpt_PurchaseRtnRegisterSummary_Report: { id: 'purchase-rtn-summary', external: 'jsmReport', jsmForm: 'Rpt_PurchaseRtnRegisterSummary_Report' },
  Rpt_SalesRtnRegisterDetail_Report: { id: 'sales-rtn-detail', external: 'jsmReport', jsmForm: 'Rpt_SalesRtnRegisterDetail_Report' },
  OldRpt_SalesRTNRegisterDetail_Report: { id: 'sales-rtn-itemdetail-new', external: 'jsmReport', jsmForm: 'OldRpt_SalesRTNRegisterDetail_Report' },
  Rpt_PurchaseRtnRegisterDetail_Report: { id: 'purchase-rtn-itemdetail', external: 'jsmReport', jsmForm: 'Rpt_PurchaseRtnRegisterDetail_Report' },

  Rpt_Jsm_Process_ItemSummary: { id: 'process-item-wise', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Process_ItemSummary' },

  Rpt_Account_ReportRpt: { id: 'master-account', external: 'jsmReport', jsmForm: 'Rpt_Account_ReportRpt' },
  Rpt_Item_Mst_Report: { id: 'master-item', external: 'jsmReport', jsmForm: 'Rpt_Item_Mst_Report' },

  Rpt_Jsm_Os_Sales_Detail: { id: 'os-debitors-detail', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Sales_Detail' },
  Rpt_Jsm_Os_Purchase_Detail: { id: 'os-creditors-detail', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Purchase_Detail' },

  Rpt_1Sales_Receipt_Reg: { id: 'recpay-sales', external: 'jsmReport', jsmForm: 'Rpt_1Sales_Receipt_Reg' },
  Rpt_1Purchase_Payment_Reg: { id: 'recpay-purchase', external: 'jsmReport', jsmForm: 'Rpt_1Purchase_Payment_Reg' },
  Rpt_1Process_Payment_Reg: { id: 'recpay-process', external: 'jsmReport', jsmForm: 'Rpt_1Process_Payment_Reg' },
  Rpt_1Job_Payment_Reg: { id: 'recpay-jobwork', external: 'jsmReport', jsmForm: 'Rpt_1Job_Payment_Reg' },

  A_Gstr1_SalesReturnSummary: { id: 'monthly-sales-return', external: 'jsmReport', jsmForm: 'A_Gstr1_SalesReturnSummary' },
  A_Gstr1_PurchaseRtn_Report: { id: 'monthly-purchase-return', external: 'jsmReport', jsmForm: 'A_Gstr1_PurchaseRtn_Report' },

  Rpt_Stk_Grey_Finish_Summary: { id: 'monthly-sales-gf', external: 'jsmReport', jsmForm: 'Rpt_Stk_Grey_Finish_Summary' },

  Rpt_StockSubItemAccReport: { id: 'accstock-subitem', external: 'jsmReport', jsmForm: 'Rpt_StockSubItemAccReport' },
  Rpt_StockSubItemAcc_DetailReport: { id: 'accstock-subitem-detail', external: 'jsmReport', jsmForm: 'Rpt_StockSubItemAcc_DetailReport' },
  Rpt_StockSubItemAcc_DetailReport_Online: { id: 'accstock-register', external: 'jsmReport', jsmForm: 'Rpt_StockSubItemAcc_DetailReport_Online' },

  Rpt_StkKgsFinishAtShop: { id: 'kgs-finish-shop', external: 'jsmReport', jsmForm: 'Rpt_StkKgsFinishAtShop' },
  Rpt_StkKgsGreyAtshop: { id: 'kgs-grey-shop', external: 'jsmReport', jsmForm: 'Rpt_StkKgsGreyAtshop' },
  Rpt_StkKgsGreyAtMill: { id: 'kgs-grey-mill', external: 'jsmReport', jsmForm: 'Rpt_StkKgsGreyAtMill' },

  Zoom_SelectDate_List_Item: { id: 'zoom-item-ledger', external: 'jsmReport', jsmForm: 'Zoom_SelectDate_List_Item' },

  Rpt_OutstatingAllPurchase_Report: { id: 'os-purchase-all', external: 'jsmReport', jsmForm: 'Rpt_OutstatingAllPurchase_Report' },
  Rpt_Sms_OsReports: { id: 'os-sms-days', external: 'jsmReport', jsmForm: 'Rpt_Sms_OsReports' },
  Rpt_Os_90Days_Eklvya: { id: 'os-90-days', external: 'jsmReport', jsmForm: 'Rpt_Os_90Days_Eklvya' },
  Rpt_Daily_TransactionNew: { id: 'daily-transaction', external: 'jsmReport', jsmForm: 'Rpt_Daily_TransactionNew' },
  Rpt_Additional_Job_Bill: { id: 'job-challan-status', external: 'jsmReport', jsmForm: 'Rpt_Additional_Job_Bill' },
  Tran_WorkChallan_PL_Repo: { id: 'job-profit-loss', external: 'jsmReport', jsmForm: 'Tran_WorkChallan_PL_Repo' },
  Rpt_Sales_Rg_Pend: { id: 'sales-rg-pending', external: 'jsmReport', jsmForm: 'Rpt_Sales_Rg_Pend' },
  Rpt_Sales_Challan_Detail_Report: { id: 'sales-challan-detail', external: 'jsmReport', jsmForm: 'Rpt_Sales_Challan_Detail_Report' },
  Rpt_Purchase_Stock: { id: 'purchase-stock-old', external: 'jsmReport', jsmForm: 'Rpt_Purchase_Stock' },
  Rpt_Purchase_Stock_LRWiseReport: { id: 'purchase-stock-lr', external: 'jsmReport', jsmForm: 'Rpt_Purchase_Stock_LRWiseReport' },
  Rpt_Purchase_Stock_Godown_Report: { id: 'purchase-stock-godown', external: 'jsmReport', jsmForm: 'Rpt_Purchase_Stock_Godown_Report' },
  Rpt_1StockSubItemAcc_DetailReport: { id: 'mill-return-to-send', external: 'jsmReport', jsmForm: 'Rpt_1StockSubItemAcc_DetailReport' },
  Rpt_Box_Stock_ItemDesc: { id: 'box-stock', external: 'jsmReport', jsmForm: 'Rpt_Box_Stock_ItemDesc' },
  Rpt_FinishStockReport: { id: 'finish-stock-excel', external: 'jsmReport', jsmForm: 'Rpt_FinishStockReport' },
  A_All_CashBank_Report: { id: 'fas-cashbank-register', external: 'jsmReport', jsmForm: 'A_All_CashBank_Report' },
  Rpt_BankStockInHandCheq: { id: 'fas-cheq-in-hand', external: 'jsmReport', jsmForm: 'Rpt_BankStockInHandCheq' },
  Rpt_Sales_Order_Detail_Report: { id: 'sales-order-register', external: 'jsmReport', jsmForm: 'Rpt_Sales_Order_Detail_Report' },
  Rpt_Purchase_Order_Detail_Rpt: { id: 'purchase-order-register', external: 'jsmReport', jsmForm: 'Rpt_Purchase_Order_Detail_Rpt' },
  Rpt_Sales_Slip_Register: { id: 'sales-slip-register', external: 'jsmReport', jsmForm: 'Rpt_Sales_Slip_Register' },
  Rpt_SalesSlipDetail_Report: { id: 'sales-slip-new-register', external: 'jsmReport', jsmForm: 'Rpt_SalesSlipDetail_Report' },
  Rpt_Lot_Costing: { id: 'process-lot-costing', external: 'jsmReport', jsmForm: 'Rpt_Lot_Costing' },
  Rpt_Cutting_Report: { id: 'process-cutting', external: 'jsmReport', jsmForm: 'Rpt_Cutting_Report' },
  Rpt_Stk_Cutting_At_Shop: { id: 'process-cutting-stock', external: 'jsmReport', jsmForm: 'Rpt_Stk_Cutting_At_Shop' },
  Rpt_Outstating_Age_Report: { id: 'os-zoom-debitors-age', external: 'jsmReport', jsmForm: 'Rpt_Outstating_Age_Report' },
  A_Jsm_Os_Sales_Age_Analysys_Updated: { id: 'os-zoom-debitors-excel-age', external: 'jsmReport', jsmForm: 'A_Jsm_Os_Sales_Age_Analysys_Updated' },
  Rpt_Outstating_ReportSales: { id: 'os-zoom-new-format', external: 'jsmReport', jsmForm: 'Rpt_Outstating_ReportSales' },
  Rpt_Sales_Interest: { id: 'sales-interest-old', external: 'jsmReport', jsmForm: 'Rpt_Sales_Interest' },
  New_Rpt_Sales_Intrest_ZoomIn: { id: 'process-interest', external: 'jsmReport', jsmForm: 'New_Rpt_Sales_Intrest_ZoomIn' },
  A_CashBankLedgerSingleSide: { id: 'fas-bank-od-interest', external: 'jsmReport', jsmForm: 'A_CashBankLedgerSingleSide' },
  A_Bank_Receipt_Bill_Os_Details: { id: 'fas-bank-voucher-print', external: 'jsmReport', jsmForm: 'A_Bank_Receipt_Bill_Os_Details' },
  Rpt_Job_Brokerage: { id: 'brokreg-jobwork', external: 'jsmReport', jsmForm: 'Rpt_Job_Brokerage' },
  A_Jsm_Brokreg_Statement_Report: { id: 'others-brokreg-all', external: 'jsmReport', jsmForm: 'A_Jsm_Brokreg_Statement_Report' },
  Rpt_Sales_Pump_Profit: { id: 'sales-profit-register', external: 'jsmReport', jsmForm: 'Rpt_Sales_Pump_Profit' },
  A_StockValueReport: { id: 'inv-stock-value', external: 'jsmReport', jsmForm: 'A_StockValueReport' },
  A_ReportYarnStock: { id: 'others-yarn-kgs-stock', external: 'jsmReport', jsmForm: 'A_ReportYarnStock' },
  Gstr_3B_TextNew_Monthly_Cess: { id: 'old-3b-cess', external: 'jsmReport', jsmForm: 'Gstr_3B_TextNew_Monthly_Cess' },
  Gstr_3BB_Zoomin_Rpt: { id: 'old-3b-zoom', external: 'jsmReport', jsmForm: 'Gstr_3BB_Zoomin_Rpt' },
  Rpt_Stock_Share: { id: 'old-share-stock', external: 'jsmReport', jsmForm: 'Rpt_Stock_Share' },
  Rpt_StockSizeWise: { id: 'old-stock-sizewise', external: 'jsmReport', jsmForm: 'Rpt_StockSizeWise' },
  Rpt_Stk_Grey_At_Shop_DateWise: { id: 'old-grey-shop-datewise', external: 'jsmReport', jsmForm: 'Rpt_Stk_Grey_At_Shop_DateWise' },
  Rpt_Jsm_SalesPurchaseVat: { id: 'old-book-printing', external: 'jsmReport', jsmForm: 'Rpt_Jsm_SalesPurchaseVat' },
  ZOld_Rpt_Os_Sales: { id: 'old-os-debitors', external: 'jsmReport', jsmForm: 'ZOld_Rpt_Os_Sales' },
  Rpt_Account_List_Print_Old: { id: 'old-list-print', external: 'jsmReport', jsmForm: 'Rpt_Account_List_Print_Old' },
  Tran_BankDetail: { id: 'old-cash-bank-flow', external: 'jsmReport', jsmForm: 'Tran_BankDetail' },
  Frm_TabReport: { id: 'old-cb-balance', external: 'jsmReport', jsmForm: 'Frm_TabReport' },
  Rpt_Process_Stock_TakaDetail: { id: 'proc-taka-detail', external: 'jsmReport', jsmForm: 'Rpt_Process_Stock_TakaDetail' },
  Zoom_SelectDate_List: { id: 'os-unadjust-setup', external: 'jsmReport', jsmForm: 'Zoom_SelectDate_List' },
  Rpt_BrokregReport: { id: 'brokreg-os-rec-pay', external: 'jsmReport', jsmForm: 'Rpt_BrokregReport' },
  Frm_BillAgistPaidDetail: { id: 'missing-bill-against-paid', external: 'jsmReport', jsmForm: 'Frm_BillAgistPaidDetail' },
  Rpt_Match8A_Report: { id: 'gst-match-8a', external: 'jsmReport', jsmForm: 'Rpt_Match8A_Report' },
  Stp_DataBaseFromTo: { id: 'jsm-db-repair', external: 'jsmReport', jsmForm: 'Stp_DataBaseFromTo' },
  GstFilingFreezeData: { id: 'gst-3b-freeze', external: 'jsmReport', jsmForm: 'GstFilingFreezeData' },
  Rpt_Update_Lot_Status: { id: 'proc-update-lot-status', external: 'jsmReport', jsmForm: 'Rpt_Update_Lot_Status' },
  Rpt_Jsm_Os_Update: { id: 'os-update-bill', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Os_Update' },
  Eway_No_Upload_Offline: { id: 'old-eway-upload', external: 'jsmReport', jsmForm: 'Eway_No_Upload_Offline' },
  Frm_Import_SalesJsm: { id: 'old-import-sales', external: 'jsmReport', jsmForm: 'Frm_Import_SalesJsm' },
  FrmReminder_All_Details: { id: 'old-reminder-details', external: 'jsmReport', jsmForm: 'FrmReminder_All_Details' },
  Tran_TradingBrokregEntry: { id: 'brokreg-sales-entry', external: 'jsmReport', jsmForm: 'Tran_TradingBrokregEntry' },
  Broker_commision_check: { id: 'old-brokreg-tax-invoice', external: 'jsmReport', jsmForm: 'Broker_commision_check' },
  Frm_Investment_Raju: { id: 'raju-investment-rpt', external: 'jsmReport', jsmForm: 'Frm_Investment_Raju' },

  // Monthly
  Rpt_BankBookRec_GstMonthWise: { id: 'monthly-bank', external: 'jsmReport', jsmForm: 'Rpt_BankBookRec_GstMonthWise' },
};

/**
 * A few JSM entries share a form with another entry but open a different screen here; those are
 * keyed by the entry's full menu path, which always wins over the form.
 */
export const PATH_HANDLERS = {
  'Others Reports > Outstanding Zoom > Debitors':
    { id: 'os-zoom-sales', external: 'jsmReport', jsmForm: 'Rpt_Outstating_Report_Sales' },
  'Others Reports > Outstanding Zoom > Creditors':
    { id: 'os-zoom-purchase', external: 'jsmReport', jsmForm: 'Rpt_Outstating_Report_Purchase' },
  'Others Reports > Outstanding Zoom > Process':
    { id: 'os-zoom-process', external: 'jsmReport', jsmForm: 'Rpt_Outstating_Report_Process' },
  'Others Reports > Outstanding Zoom > JobWork':
    { id: 'os-zoom-jobwork', external: 'jsmReport', jsmForm: 'Rpt_Outstating_Report_Jobwork' },
  'Others Reports > Outstanding > Month O/s. > Sales':
    { id: 'os-month-sales', external: 'jsmReport', jsmForm: 'A_Textiles_Outstanding_MonthWise_Sales' },
  'Others Reports > Outstanding > Month O/s. > Purchase':
    { id: 'os-month-purchase', external: 'jsmReport', jsmForm: 'A_Textiles_Outstanding_MonthWise_Purchase' },
  'Others Reports > Brokreg Statment > Sales > Bill Date Wise':
    { id: 'brokreg-sales-bill', external: 'jsmReport', jsmForm: 'A_BrokregStatment_SalesBillDate' },
  'Others Reports > Brokreg Statment > Sales > Rec.Date Wise':
    { id: 'brokreg-sales-rec', external: 'jsmReport', jsmForm: 'A_BrokregStatment_SalesRecDate' },
  'Others Reports > Brokreg Statment > Purchase > Bill Date Wise':
    { id: 'brokreg-purchase-bill', external: 'jsmReport', jsmForm: 'A_BrokregStatment_PurchaseBillDate' },
  'Others Reports > Brokreg Statment > Purchase > Paid Date Wise':
    { id: 'brokreg-purchase-paid', external: 'jsmReport', jsmForm: 'A_BrokregStatment_PurchasePaidDate' },
  'Others Reports > Master List > Envelope':
    { id: 'master-envelope', external: 'jsmReport', jsmForm: 'Rpt_Account_List_Print_Envelope' },
  'Others Reports > Master List > Label Printing':
    { id: 'master-label', external: 'jsmReport', jsmForm: 'Rpt_Account_List_Print_Label' },
  'Reports > Fas Reports > Ledger Interest':
    { id: 'fas-interest', external: 'jsmReport', jsmForm: 'A_AccountLedgerDoubleSide_Interest' },
  'Reports > Fas Reports > Confirmation':
    { id: 'fas-confirm', external: 'jsmReport', jsmForm: 'A_AccountLedgerDoubleSide_Confirmation' },
  'Reports > Purchase > Purchase Bill > Detail':
    { id: 'purchase-detail', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Purchase_Detail' },
  'Reports > Sales > Sales Return > Detail':
    { id: 'sales-return-detail', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Sales_Return_Detail' },
  'Reports > Purchase > Purchase Return > Detail':
    { id: 'purchase-return-detail', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Purchase_Return_Detail' },
  'Others Reports > Old Reports > Sales > SalesDetail':
    { id: 'old-sales-detail', external: 'jsmReport', jsmForm: 'Rpt_Jsm_Sales_Detail' },
  'Reports > Fas Reports > Bank / Cash Book > Cash Book':
    { id: 'fas-cashbook-cash', external: 'jsmReport', jsmForm: 'Rpt_cashbank1' },
  'Reports > Tds Reports > Party Wise Monthly Report':
    { id: 'tds-monthly', external: 'jsmReport', jsmForm: 'Rpt_Tds2_Prty_Mnth_Wise#Month' },
  'Reports > Monthly Reports > Sales':
    { id: 'monthly-sales', external: 'jsmReport', jsmForm: 'Rpt_SalesRegisterSummary_Report#Month' },
  'Reports > Monthly Reports > Purchase':
    { id: 'monthly-purchase', external: 'jsmReport', jsmForm: 'Rpt_PurchaseRegisterSummary_Report#Month' },
  'Reports > Tds Reports > Tds Register':
    { id: 'tds-reg', external: 'jsmReport', jsmForm: 'Rpt_TdsReports' },
  // JSM's Stock Mts Reports opens its own Rpt_Stk_Meter screen (Fold.Mts Wise, 6-NI, With JobWork), not the Kgs one
  'Reports > Inv Stock Ledger > Stock Mts Reports':
    { id: 'stock-mts', external: 'jsmReport', jsmForm: 'Rpt_Stk_Meter' },
  'Reports > Inv Stock Ledger > Stock Mts Reports(Kgs)':
    { id: 'stock-mts-kgs', external: 'jsmReport', jsmForm: 'Rpt_Stk_Meter_TanusKgs#Kgs' },
  'Reports > Tcs Reports > Tcs Purchase Register':
    { id: 'tcs-purchase', external: 'jsmReport', jsmForm: 'Rpt_TcsReports#Purchase' },
  'Reports > Fas Reports > Bank / Cash Book > Reconciliation':
    { id: 'fas-bank-recon', external: 'bankRecon' },
  'Reports > Fas Reports > Bank / Cash Book > Recon.Test':
    { id: 'fas-bank-recon-test', external: 'jsmReport', jsmForm: 'Rpt_CB1_Reconsilation' },
  'Reports > Sales > Sales Bill > Interest Bill Wise New':
    { id: 'sales-interest-new', external: 'jsmReport', jsmForm: 'New_Rpt_Sales_Intrest_ZoomIn_New_Sales' },
  'Reports > Purchase > Purchase Bill > Purchase Bill Wise Interest':
    { id: 'purchase-interest', external: 'jsmReport', jsmForm: 'New_Rpt_Sales_Intrest_ZoomIn_New_Purchase' },
  'Others Reports > Extra Report > Balance':
    { id: 'extra-balance', external: 'jsmReport', jsmForm: 'Frm_TabReport' },
};
