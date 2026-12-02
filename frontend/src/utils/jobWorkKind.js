/**
 * Distinguish Job Work challans from Mill / Process challans.
 * Matches backend (jcEngine.js / processStock.js / gstReturnService.js):
 * - Explicit `workKind === 'Job'` -> Job Work
 * - Explicit `workKind === 'Mill'` -> Mill / Process
 * - Legacy rows without `workKind`: `processType === 'Job Work'` or `jobCardNo` ending in `/J` -> Job Work
 */
export const isJobWorkEntry = (j) => {
  if (!j) return false;
  if (j.workKind === 'Job') return true;
  if (j.workKind === 'Mill') return false;
  if (String(j.processType || '').trim() === 'Job Work') return true;
  if (/\/j$/i.test(String(j.jobCardNo || '').trim())) return true;
  return false;
};

export const isMillWorkEntry = (j) => Boolean(j) && !isJobWorkEntry(j);
