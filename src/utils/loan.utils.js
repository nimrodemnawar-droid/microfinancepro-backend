const { addMonths, toDateString } = require('./helpers');

/**
 * Calculate reducing-balance repayment schedule.
 * Returns { monthlyPayment, totalInterest, rows[] }
 *
 * @param {number} principal     - Loan amount
 * @param {number} annualRate    - Annual interest rate (e.g. 18 for 18%)
 * @param {number} termMonths    - Loan term in months
 * @param {string} startDate     - Disbursement date (YYYY-MM-DD), defaults to today
 * @param {string} type          - 'reducing' | 'flat'
 */
const calculateRepaymentSchedule = (principal, annualRate, termMonths, startDate = null, type = 'reducing') => {
  const start  = startDate ? new Date(startDate) : new Date();
  const P      = parseFloat(principal);
  const r      = parseFloat(annualRate) / 100 / 12; // monthly rate
  const n      = parseInt(termMonths);

  let monthlyPayment;
  if (type === 'flat') {
    const totalInterest = P * (annualRate / 100) * (n / 12);
    monthlyPayment = (P + totalInterest) / n;
  } else {
    // Reducing balance formula: M = P * r(1+r)^n / ((1+r)^n - 1)
    if (r === 0) {
      monthlyPayment = P / n;
    } else {
      monthlyPayment = P * r * Math.pow(1 + r, n) / (Math.pow(1 + r, n) - 1);
    }
  }

  const rows = [];
  let balance = P;
  let totalInterest = 0;

  for (let i = 1; i <= n; i++) {
    const dueDate       = addMonths(start, i);
    const interest      = type === 'flat' ? (P * (annualRate / 100) / 12) : (balance * r);
    const principalPart = Math.min(monthlyPayment - interest, balance);
    const total         = principalPart + interest;
    balance             = Math.max(0, balance - principalPart);
    totalInterest      += interest;

    rows.push({
      instalment:  i,
      dueDate:     toDateString(dueDate),
      principal:   +principalPart.toFixed(2),
      interest:    +interest.toFixed(2),
      total:       +total.toFixed(2),
      balanceAfter: +balance.toFixed(2),
    });
  }

  return {
    monthlyPayment:  +monthlyPayment.toFixed(2),
    totalInterest:   +totalInterest.toFixed(2),
    totalRepayable:  +(P + totalInterest).toFixed(2),
    rows,
  };
};

/**
 * Calculate PAR (Portfolio at Risk) for a set of loans
 * PAR30 = outstanding balance of loans >30 days overdue / total outstanding
 */
const calculatePAR = (loans, days = 30) => {
  const total   = loans.reduce((sum, l) => sum + parseFloat(l.outstanding_balance || 0), 0);
  const overdue = loans.filter(l => l.days_overdue > days)
                       .reduce((sum, l) => sum + parseFloat(l.outstanding_balance || 0), 0);
  return total > 0 ? +((overdue / total) * 100).toFixed(2) : 0;
};

/**
 * Update days_overdue for all active/overdue loans (run as a daily cron)
 */
const updateDaysOverdue = async (dbQuery) => {
  await dbQuery(`
    UPDATE loans SET
      days_overdue = GREATEST(0, CURRENT_DATE - next_due_date),
      status = CASE
        WHEN CURRENT_DATE > next_due_date AND status = 'active' THEN 'overdue'
        WHEN CURRENT_DATE <= next_due_date AND status = 'overdue' THEN 'active'
        ELSE status
      END,
      updated_at = NOW()
    WHERE status IN ('active', 'overdue')
  `);
};

module.exports = { calculateRepaymentSchedule, calculatePAR, updateDaysOverdue };
