/**
 * Form-specific Party dropdown filters matching JSM account groups:
 * - Mill Issue / Mill Receive -> CREDITORS FOR PROCESS (Mill) only
 * - Job Issue / Job Receive   -> CREDITORS FOR JOBWORK (Job) only
 * - Purchase                  -> SUNDRY CREDITORS / Suppliers only (excludes Salary, Process, Jobwork, Brokerage)
 * - Sales                     -> SUNDRY DEBTORS / Customers only
 */

const groupOf = (p) => String(p?.group || '').trim().toUpperCase();
const typeOf = (p) => String(p?.type || '').trim();

export function isMillParty(p) {
  if (!p) return false;
  const g = groupOf(p);
  const t = typeOf(p);
  if (g) {
    return g.includes('PROCESS') || g.includes('MILL');
  }
  return t === 'Job Worker' || t === 'Both';
}

export function isJobWorkParty(p) {
  if (!p) return false;
  const g = groupOf(p);
  const t = typeOf(p);
  if (g) {
    return g.includes('JOB');
  }
  return t === 'Job Worker' || t === 'Both';
}

export function isPurchaseParty(p) {
  if (!p) return false;
  const g = groupOf(p);
  const t = typeOf(p);
  if (g) {
    if (
      g.includes('SALARY') ||
      g.includes('BROKER') ||
      g.includes('PROCESS') ||
      g.includes('MILL') ||
      g.includes('JOB') ||
      g.includes('BANK') ||
      g.includes('CASH') ||
      g.includes('EXPENSE') ||
      g.includes('CAPITAL') ||
      g.includes('INCOME') ||
      g.includes('DUTIES') ||
      g.includes('DEBTOR')
    ) {
      return false;
    }
    if (g.includes('CREDITOR')) return true;
  }
  return t === 'Supplier' || t === 'Both';
}

export function isSalesParty(p) {
  if (!p) return false;
  const g = groupOf(p);
  const t = typeOf(p);
  if (g) {
    if (
      g.includes('CREDITOR') ||
      g.includes('SALARY') ||
      g.includes('BROKER') ||
      g.includes('PROCESS') ||
      g.includes('MILL') ||
      g.includes('JOB') ||
      g.includes('BANK') ||
      g.includes('CASH') ||
      g.includes('EXPENSE') ||
      g.includes('CAPITAL') ||
      g.includes('INCOME') ||
      g.includes('DUTIES')
    ) {
      return false;
    }
    if (g.includes('DEBTOR')) return true;
  }
  return t === 'Customer' || t === 'Both' || !t;
}
