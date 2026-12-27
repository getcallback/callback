/**
 * all-in-comp.mjs — what a package is worth in a year.
 *
 * Formula:
 *   cashTC        = base + bonus$             (bonus$ = base * bonus%)
 *   allIn         = cashTC + match$ + health + ptoValue + equity - commuteAnnual
 *   match$        = base * match%
 *   ptoValue      = (ptoDays / 260) * cashTC
 *   commuteAnnual = commuteMonthly * 12
 */

export function computeAllIn({ base, bonusPct, matchPct, health, ptoDays, commuteMonthly = 0, equity = 0 }) {
  const bonusAmount = base * (bonusPct / 100);
  const cashTC = base + bonusAmount;
  const matchAmount = base * (matchPct / 100);
  const ptoValue = (ptoDays / 260) * cashTC;
  const commuteAnnual = commuteMonthly * 12;
  const allIn = cashTC + matchAmount + health + ptoValue + equity - commuteAnnual;
  return {
    base, bonusPct, bonusAmount, cashTC, matchPct, matchAmount, health,
    ptoDays, ptoValue, equity, commuteMonthly, commuteAnnual, allIn,
  };
}
