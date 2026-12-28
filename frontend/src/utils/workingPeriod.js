import useConfigStore from '../store/useConfigStore';
import { periodOfYear } from './workingYear';

/** Report dates { year, from, to, end, today } (yyyy-mm-dd) of the year chosen with Change Year (F2). */
export function workingPeriod() {
  const s = useConfigStore.getState();
  return periodOfYear(s.companySettings?.financialYear || s.financialYear);
}
