'use strict';

// MST_ACG_MAST.GRCHR_CODE per JSM head (JSM's own group master); a head without one sorts as "99".
const SCHEDULE_CODE = {
  'CAPITAL ACCOUNT': '1',
  'SECURED LOANS': '2',
  'UNSECURED LOAN': '3',
  'SUNDRY CREDITORS': '4',
  'CREDITORS FOR BROKERAGE': '5',
  'CREDITORS FOR PROCESS': '7',
  'CREDITORS FOR JOBWORK': '8',
  'CREDITORS FOR SALARY': '10',
  PROVISIONS: '12',
  'CURRENT ASSETS': '13',
  INVESTMENTS: '14',
  'LOAN & ADVANCE (ASSETS)': '15',
  'SUNDRY DEBTORS': '16',
  'TRADING EXPENSE': '17',
  'TRADING INCOME': '18',
  'PROFIT & LOSS EXPENSE': '19',
  'PROFIT & LOSS INCOME': '20',
};
const scheduleOf = (head) => SCHEDULE_CODE[String(head || '').toUpperCase()] || '99';

module.exports = { SCHEDULE_CODE, scheduleOf };
