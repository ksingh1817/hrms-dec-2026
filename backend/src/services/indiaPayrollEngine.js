import { round2 } from '../utils/dates.js';

/**
 * Reference India Statutory Tax Config (FY 2026-27 defaults).
 * IMPORTANT: Verify all slabs, ceilings, rebates, and state Professional Tax rules
 * against current official Government of India / EPFO / ESIC / State PT notifications
 * and a qualified CA before live payroll filing.
 */
export const DEFAULT_INDIA_TAX_CONFIG_FY2627 = {
  financialYear: '2026-27',
  effectiveFrom: '2026-04-01',
  standardDeductionNew: 75000,
  standardDeductionOld: 50000,
  rebate87aLimitNew: 1200000,
  rebate87aLimitOld: 500000,
  cessRatePercent: 4,
  newRegimeSlabs: [
    { min: 0, max: 400000, rate: 0 },
    { min: 400000, max: 800000, rate: 5 },
    { min: 800000, max: 1200000, rate: 10 },
    { min: 1200000, max: 1600000, rate: 15 },
    { min: 1600000, max: 2000000, rate: 20 },
    { min: 2000000, max: 2400000, rate: 25 },
    { min: 2400000, max: null, rate: 30 },
  ],
  oldRegimeSlabs: [
    { min: 0, max: 250000, rate: 0 },
    { min: 250000, max: 500000, rate: 5 },
    { min: 500000, max: 1000000, rate: 20 },
    { min: 1000000, max: null, rate: 30 },
  ],
  surchargeSlabs: [
    { min: 5000000, max: 10000000, rate: 10 },
    { min: 10000000, max: 20000000, rate: 15 },
    { min: 20000000, max: 50000000, rate: 25 },
    { min: 50000000, max: null, rate: 25 },
  ],
  epfEmployeeRate: 12,
  epfEmployerRate: 12,
  epfWageCeiling: 15000,
  epfEnforceCeiling: true,
  esiEmployeeRate: 0.75,
  esiEmployerRate: 3.25,
  esiWageCeiling: 21000,
  professionalTaxSlabs: {
    MH: [
      { min: 0, max: 7500, amount: 0 },
      { min: 7500, max: 10000, amount: 175 },
      { min: 10000, max: null, amount: 200 },
    ],
    KA: [
      { min: 0, max: 24999, amount: 0 },
      { min: 24999, max: null, amount: 200 },
    ],
    TS: [
      { min: 0, max: 15000, amount: 0 },
      { min: 15000, max: 20000, amount: 150 },
      { min: 20000, max: null, amount: 200 },
    ],
    TN: [
      { min: 0, max: 21000, amount: 0 },
      { min: 21000, max: null, amount: 208 },
    ],
    WB: [
      { min: 0, max: 10000, amount: 0 },
      { min: 10000, max: 15000, amount: 110 },
      { min: 15000, max: 25000, amount: 130 },
      { min: 25000, max: 40000, amount: 150 },
      { min: 40000, max: null, amount: 200 },
    ],
    GJ: [
      { min: 0, max: 12000, amount: 0 },
      { min: 12000, max: null, amount: 200 },
    ],
    DL: [{ min: 0, max: null, amount: 0 }],
  },
};

export function calculateProgressiveTax(taxableIncome, slabs = []) {
  const income = Math.max(0, Number(taxableIncome || 0));
  let total = 0;
  const breakdown = [];
  for (const slab of slabs) {
    const min = Number(slab.min || 0);
    const max = slab.max === null || slab.max === undefined ? Infinity : Number(slab.max);
    const rate = Number(slab.rate || 0);
    if (income <= min) continue;
    const taxablePortion = Math.min(income, max) - min;
    const tax = round2((taxablePortion * rate) / 100);
    total += tax;
    breakdown.push({ min, max: Number.isFinite(max) ? max : null, rate, taxablePortion: round2(taxablePortion), tax });
  }
  return { tax: round2(total), breakdown };
}

export function calculateSurcharge(baseTax, taxableIncome, surchargeSlabs = []) {
  const income = Number(taxableIncome || 0);
  if (baseTax <= 0 || !Array.isArray(surchargeSlabs)) return 0;
  let rate = 0;
  for (const slab of surchargeSlabs) {
    const min = Number(slab.min || 0);
    const max = slab.max === null || slab.max === undefined ? Infinity : Number(slab.max);
    if (income > min && income <= max) {
      rate = Number(slab.rate || 0);
      break;
    }
  }
  return round2((baseTax * rate) / 100);
}

export function calculateProfessionalTax(monthlyGross, state = 'MH', ptSlabsMap = {}) {
  const gross = Math.max(0, Number(monthlyGross || 0));
  const slabs = ptSlabsMap?.[String(state || 'MH').toUpperCase()] || [];
  for (const slab of slabs) {
    const min = Number(slab.min || 0);
    const max = slab.max === null || slab.max === undefined ? Infinity : Number(slab.max);
    if (gross > min && gross <= max) return round2(slab.amount || 0);
    if (min === 0 && gross === 0) return round2(slab.amount || 0);
  }
  return 0;
}

export function calculateIndiaStatutory({
  monthlyBase,
  monthlyGross,
  annualTaxableGross = null,
  config = DEFAULT_INDIA_TAX_CONFIG_FY2627,
  profile = {},
}) {
  const regime = String(profile?.regime || 'NEW').toUpperCase() === 'OLD' ? 'OLD' : 'NEW';
  const state = String(profile?.state || 'MH').toUpperCase();
  const annualGross = annualTaxableGross !== null ? Math.max(0, Number(annualTaxableGross)) : Math.max(0, Number(monthlyGross || 0) * 12);

  // EPF (employee & employer)
  const pfOptIn = profile?.pfOptIn !== false;
  const epfWageBase = config.epfEnforceCeiling ? Math.min(monthlyBase, Number(config.epfWageCeiling || 15000)) : monthlyBase;
  const epfEmployee = pfOptIn ? round2((epfWageBase * Number(config.epfEmployeeRate || 12)) / 100) : 0;
  const epfEmployer = pfOptIn ? round2((epfWageBase * Number(config.epfEmployerRate || 12)) / 100) : 0;

  // ESI (eligibility <= ceiling)
  const esiOptIn = profile?.esiOptIn !== false;
  const esiEligible = esiOptIn && monthlyGross <= Number(config.esiWageCeiling || 21000);
  const esiEmployee = esiEligible ? round2((monthlyGross * Number(config.esiEmployeeRate || 0.75)) / 100) : 0;
  const esiEmployer = esiEligible ? round2((monthlyGross * Number(config.esiEmployerRate || 3.25)) / 100) : 0;

  // State Professional Tax
  const professionalTax = calculateProfessionalTax(monthlyGross, state, config.professionalTaxSlabs);

  // Income Tax (Old vs New Regime)
  const standardDeduction = regime === 'OLD' ? Number(config.standardDeductionOld || 50000) : Number(config.standardDeductionNew || 75000);
  const declared80C = regime === 'OLD' ? Math.min(150000, Math.max(0, Number(profile?.declared80C || 0))) : 0;
  const declared80D = regime === 'OLD' ? Math.min(100000, Math.max(0, Number(profile?.declared80D || 0))) : 0;
  const declaredHra = regime === 'OLD' ? Math.max(0, Number(profile?.declaredHra || 0)) : 0;
  const declaredOther = regime === 'OLD' ? Math.max(0, Number(profile?.declaredOtherExemption || 0)) : 0;
  const annualPtDeduction = regime === 'OLD' ? professionalTax * 12 : 0;

  const totalExemptions = round2(standardDeduction + declared80C + declared80D + declaredHra + declaredOther + annualPtDeduction);
  const taxableIncome = round2(Math.max(0, annualGross - totalExemptions));

  const slabs = regime === 'OLD' ? config.oldRegimeSlabs : config.newRegimeSlabs;
  const progressive = calculateProgressiveTax(taxableIncome, slabs);

  // Section 87A Rebate (simplified limit check)
  const rebateLimit = regime === 'OLD' ? Number(config.rebate87aLimitOld || 500000) : Number(config.rebate87aLimitNew || 1200000);
  const rebate87a = taxableIncome <= rebateLimit ? progressive.tax : 0;
  const taxAfterRebate = round2(Math.max(0, progressive.tax - rebate87a));

  const surcharge = calculateSurcharge(taxAfterRebate, taxableIncome, config.surchargeSlabs);
  const cess = round2(((taxAfterRebate + surcharge) * Number(config.cessRatePercent || 4)) / 100);
  const annualTax = round2(taxAfterRebate + surcharge + cess);
  const monthlyTds = round2(annualTax / 12);

  const totalEmployeeStatutory = round2(epfEmployee + esiEmployee + professionalTax + monthlyTds);
  const totalEmployerContributions = round2(epfEmployer + esiEmployer);

  return {
    financialYear: config.financialYear,
    regime,
    state,
    annualGross: round2(annualGross),
    standardDeduction,
    totalExemptions,
    taxableIncome,
    slabBreakdown: progressive.breakdown,
    baseTax: progressive.tax,
    rebate87a,
    surcharge,
    cess,
    annualTax,
    monthlyTds,
    epfEmployee,
    epfEmployer,
    esiEmployee,
    esiEmployer,
    esiEligible,
    professionalTax,
    totalEmployeeStatutory,
    totalEmployerContributions,
    disclaimer: 'Reference calculation using configured FY slabs. Validate against official statutory rules and a CA before filing.',
  };
}
