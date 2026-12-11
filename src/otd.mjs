import { readFileSync } from 'node:fs';

const datasetUrl = new URL('../data/us-car-tax-rules-2026.json', import.meta.url);

/**
 * Full 2026 US 50-state + DC car sales tax, doc fee cap, and trade-in credit dataset.
 */
export const US_CAR_TAX_DATASET_2026 = Object.freeze(
  JSON.parse(readFileSync(datasetUrl, 'utf8')),
);

/**
 * Array of all 51 US jurisdiction rules (50 states + District of Columbia).
 */
export const US_CAR_TAX_RULES_2026 = Object.freeze(
  US_CAR_TAX_DATASET_2026.states.map((rule) => Object.freeze({ ...rule })),
);

/**
 * Lookup map of jurisdiction rules keyed by 2-letter uppercase postal code (e.g. "CA", "TX", "DC").
 */
export const RULES_BY_STATE = Object.freeze(
  Object.fromEntries(US_CAR_TAX_RULES_2026.map((rule) => [rule.code, rule])),
);

/**
 * Round a numeric value to 2 decimal places (US cents).
 * @param {number} n
 * @returns {number}
 */
export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function fmtUSD(n) {
  const val = Number.isFinite(n) ? n : 0;
  const sign = val < 0 ? '-' : '';
  return (
    sign +
    '$' +
    Math.abs(val).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function clampNonNegative(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function normalizeCondition(condition) {
  const value = condition ?? 'new';
  if (value !== 'new' && value !== 'used') {
    throw new Error(`Invalid vehicleCondition: "${value}". Expected "new" or "used".`);
  }
  return value;
}

/**
 * Retrieve a 2026 state tax & fee rule by 2-letter state code.
 * @param {string} stateCode
 */
export function getStateRule(stateCode) {
  if (typeof stateCode !== 'string' || !stateCode.trim()) {
    throw new Error('stateCode is required (e.g. "CA", "TX", "FL").');
  }
  const code = stateCode.trim().toUpperCase();
  const rule = RULES_BY_STATE[code];
  if (!rule) {
    throw new Error(`Unknown US state/jurisdiction code: "${stateCode}"`);
  }
  return rule;
}

function resolveRule(stateOrRule) {
  return typeof stateOrRule === 'string' ? getStateRule(stateOrRule) : stateOrRule;
}

function getDocCapLabel(capType, exceeded = false) {
  if (capType === 'safe_harbor') {
    return exceeded
      ? 'Above $225 OCCC safe harbor · ask for justification'
      : 'OCCC safe harbor';
  }
  if (capType === 'uncapped') return 'Uncapped';
  return 'Statutory cap';
}

/**
 * Compute the effective statutory dealer documentation fee cap for a state and vehicle selling price.
 * Accounts for percentage-or-cap states (MI: min($280, 5%), MN: min($350, 10%), OH: min($398, 10%)).
 *
 * @param {string | object} stateOrRule - 2-letter state code or rule object.
 * @param {number} [sellingPrice=0] - Vehicle selling price in USD.
 * @returns {number | null} Effective cap in USD, or null if uncapped.
 */
export function getEffectiveDocFeeCap(stateOrRule, sellingPrice = 0) {
  const rule = resolveRule(stateOrRule);
  if (rule.docFeeCap == null) return null;
  const price = clampNonNegative(sellingPrice);
  if (rule.docFeeCapType === 'percent_or_cap' && rule.docFeeCapPct && price > 0) {
    return round2(Math.min(rule.docFeeCap, price * (rule.docFeeCapPct / 100)));
  }
  return rule.docFeeCap;
}

/**
 * Compute the trade-in sales tax credit applied under a state's 2026 rules.
 * Handles full credit, no credit (CA, HI, VA, DC, OR), capped credit (MI $12,000), and new-only (OH).
 *
 * @param {string | object} stateOrRule - 2-letter state code or rule object.
 * @param {'new' | 'used'} vehicleCondition - Vehicle condition.
 * @param {number} tradeInValue - Trade-in allowance in USD.
 * @returns {number} Trade-in credit deductible from the taxable base.
 */
export function getTradeInCredit(stateOrRule, vehicleCondition, tradeInValue) {
  const rule = resolveRule(stateOrRule);
  const condition = normalizeCondition(vehicleCondition);
  const trade = clampNonNegative(tradeInValue);

  if (rule.tradeInTaxCredit === 'none') return 0;
  if (rule.tradeInTaxCredit === 'full') return trade;
  if (rule.tradeInTaxCredit === 'capped') {
    return Math.min(trade, rule.tradeInCreditCap ?? 0);
  }
  if (rule.tradeInTaxCredit === 'new_only') {
    return condition === 'new' ? trade : 0;
  }
  return 0;
}

/**
 * Determine whether a manufacturer cash rebate reduces the taxable base under a state's 2026 rules.
 * Handles boolean flags and condition-dependent rules (e.g., GA Form MV-7D: new retail sales only).
 *
 * @param {string | object} stateOrRule - 2-letter state code or rule object.
 * @param {'new' | 'used'} [vehicleCondition='new'] - Vehicle condition.
 * @returns {boolean}
 */
export function doesRebateReduceTax(stateOrRule, vehicleCondition = 'new') {
  const rule = resolveRule(stateOrRule);
  const condition = normalizeCondition(vehicleCondition);
  if (rule.rebateReducesTax === 'new_only') {
    return condition === 'new';
  }
  return Boolean(rule.rebateReducesTax);
}

function computeTaxForBase(rule, condition, base, localPct) {
  const rs = rule.stateTaxRatePct / 100;
  const rl = (rule.allowsLocalTax ? localPct : 0) / 100;
  let stateTax = 0;
  let localTax = 0;

  if (rule.taxModel === 'standard') {
    stateTax = round2(base * rs);
    localTax = round2(base * rl);
    if (rule.minTax && base > 0 && stateTax + localTax < rule.minTax) {
      stateTax = rule.minTax;
      localTax = 0;
    }
  } else if (rule.taxModel === 'local_surtax_capped') {
    stateTax = round2(base * rs);
    localTax = round2(Math.min(base, rule.localSurtaxBaseCap ?? 5000) * rl);
  } else if (rule.taxModel === 'max_tax_cap') {
    stateTax = round2(Math.min(base * rs, rule.maxTaxCap ?? 500));
    localTax = 0;
  } else if (rule.taxModel === 'new_only_privilege') {
    stateTax = condition === 'new' ? round2(base * rs) : 0;
    localTax = 0;
  } else {
    // no_tax (MT, NH, AK — AK allows optional municipal local tax)
    stateTax = 0;
    localTax = round2(base * rl);
  }

  return { stateTax, localTax, totalTax: round2(stateTax + localTax) };
}

/**
 * Calculate the itemized Out-the-Door (OTD) vehicle price under 2026 US state rules.
 *
 * @param {object} input
 * @param {string} input.stateCode - 2-letter US state or DC code (e.g. "CA", "FL", "TX").
 * @param {'new' | 'used'} [input.vehicleCondition='new'] - Vehicle condition (matters for OR & OH).
 * @param {number} input.sellingPrice - Negotiated vehicle selling price in USD.
 * @param {number} [input.manufacturerRebate=0] - Manufacturer / OEM cash rebate in USD.
 * @param {number} [input.tradeInValue=0] - Trade-in allowance in USD.
 * @param {number} [input.tradeInPayoff=0] - Remaining loan payoff on trade-in in USD.
 * @param {number} [input.localTaxRatePct] - Local county/city tax rate (%). Defaults to state's defaultLocalTaxRatePct when local tax is allowed; forced to 0 when disallowed.
 * @param {number} [input.dealerDocFee=0] - Dealer documentation fee in USD.
 * @param {number} [input.titleAndRegistrationFee=0] - Government title, tag & registration fee in USD.
 * @param {number} [input.taxableAddOns=0] - Taxable dealer add-ons in USD.
 * @param {number} [input.nonTaxableAddOns=0] - Non-taxable dealer add-ons / F&I products in USD.
 */
export function calculateOtdPrice(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('calculateOtdPrice expects an input object.');
  }

  const rule = getStateRule(input.stateCode);
  const condition = normalizeCondition(input.vehicleCondition);

  const P = clampNonNegative(input.sellingPrice);
  const R = clampNonNegative(input.manufacturerRebate);
  const T = clampNonNegative(input.tradeInValue);
  const L = clampNonNegative(input.tradeInPayoff);
  const D = clampNonNegative(input.dealerDocFee);
  const G = clampNonNegative(input.titleAndRegistrationFee);
  const At = clampNonNegative(input.taxableAddOns);
  const An = clampNonNegative(input.nonTaxableAddOns);

  const rawLocalPct =
    input.localTaxRatePct === undefined
      ? rule.defaultLocalTaxRatePct
      : input.localTaxRatePct;
  const localPct = rule.allowsLocalTax ? clampNonNegative(rawLocalPct) : 0;

  const tCredit = getTradeInCredit(rule, condition, T);
  const rebateDeductible = doesRebateReduceTax(rule, condition);

  const calcBase = (price, tradeCredit, taxAddOns) => {
    if (rule.taxModel === 'new_only_privilege') {
      if (condition === 'used') return 0;
      return Math.max(0, price + taxAddOns - (rebateDeductible ? R : 0));
    }
    return Math.max(
      0,
      price +
        taxAddOns +
        (rule.docFeeTaxable ? D : 0) -
        (rebateDeductible ? R : 0) -
        tradeCredit,
    );
  };

  const taxableBase = round2(calcBase(P, tCredit, At));
  const { stateTax, localTax, totalTax } = computeTaxForBase(
    rule,
    condition,
    taxableBase,
    localPct,
  );

  const baseNoTrade = round2(calcBase(P, 0, At));
  const taxNoTrade = computeTaxForBase(
    rule,
    condition,
    baseNoTrade,
    localPct,
  ).totalTax;
  const tradeInTaxSavings = round2(Math.max(0, taxNoTrade - totalTax));

  const baseNoAddOns = round2(calcBase(P, tCredit, 0));
  const taxNoAddOns = computeTaxForBase(
    rule,
    condition,
    baseNoAddOns,
    localPct,
  ).totalTax;
  const addOnsTaxImpact = round2(Math.max(0, totalTax - taxNoAddOns));

  const vehicleTotalBeforeTradeEquity = round2(P + At + An + D + G + totalTax - R);
  const netTradeEquity = round2(T - L);
  const netOtd = round2(vehicleTotalBeforeTradeEquity - netTradeEquity);

  const effCap = getEffectiveDocFeeCap(rule, P);
  const exceeded = effCap != null && D > effCap;
  const capLabel = getDocCapLabel(rule.docFeeCapType, exceeded);

  let docFeeCapWarning = {
    exceeded: false,
    capAmount: effCap,
    overCapBy: 0,
    capType: rule.docFeeCapType,
    capLabel,
    authority: rule.docFeeAuthority,
    severity: 'none',
    message: '',
  };

  if (exceeded && effCap != null) {
    const over = round2(D - effCap);
    const isSafeHarbor = rule.docFeeCapType === 'safe_harbor';
    docFeeCapWarning = {
      exceeded: true,
      capAmount: effCap,
      overCapBy: over,
      capType: rule.docFeeCapType,
      capLabel,
      authority: rule.docFeeAuthority,
      severity: isSafeHarbor ? 'warning' : 'violation',
      message: isSafeHarbor
        ? `Above ${fmtUSD(effCap)} OCCC safe harbor (+${fmtUSD(over)}) · Ask dealer for cost justification`
        : `Quoted ${fmtUSD(D)} · Statutory cap ${fmtUSD(effCap)} · Excess +${fmtUSD(over)}`,
    };
  }

  return {
    stateCode: rule.code,
    stateName: rule.name,
    taxLabel: rule.taxLabel,
    taxModel: rule.taxModel,
    vehicleCondition: condition,
    sellingPrice: P,
    dealerDocFee: D,
    taxableBase,
    tradeInTaxCreditApplied: tCredit,
    stateTax,
    localTax,
    totalTax,
    effectiveTaxRatePct: P > 0 ? round2((totalTax / P) * 100) : 0,
    vehicleTotalBeforeTradeEquity,
    grossOtd: vehicleTotalBeforeTradeEquity,
    netTradeEquity,
    netOtd,
    tradeInTaxSavings,
    breakEvenPrivateSalePrice: round2(T + tradeInTaxSavings),
    addOnsTotal: round2(At + An),
    taxableAddOns: At,
    nonTaxableAddOns: An,
    addOnsTaxImpact,
    docFeeCapWarning,
    effectiveLocalPct: localPct,
  };
}

/**
 * Reverse OTD budget solver using binary search over integer cents.
 * Finds the exact maximum vehicle selling price (to $0.01) whose calculated net OTD
 * does not exceed `targetOtdBudget`, accurately honoring every state's non-linear
 * tax rules (FL $5,000 surtax cap, SC $500 max tax, VA $75 min tax, MI $12,000 trade-in cap,
 * OH new-only trade-in, OR 0.5% new-only privilege tax, etc.).
 *
 * @param {number} targetOtdBudget - Hard maximum out-the-door budget in USD.
 * @param {object} options - Same fields as `calculateOtdPrice`, excluding `sellingPrice`.
 */
export function solveMaxVehiclePrice(targetOtdBudget, options) {
  if (!options || typeof options !== 'object') {
    throw new Error('solveMaxVehiclePrice expects an options object containing stateCode.');
  }

  // Validate stateCode & vehicleCondition upfront
  getStateRule(options.stateCode);
  normalizeCondition(options.vehicleCondition);

  const budget = round2(clampNonNegative(targetOtdBudget));
  const forwardAtZero = calculateOtdPrice({ ...options, sellingPrice: 0 });
  const fixedFloor = round2(Math.max(0, forwardAtZero.netOtd));

  const makeInfeasible = () => {
    const forwardAtOne = calculateOtdPrice({ ...options, sellingPrice: 1 });
    const minBudgetNeeded = round2(Math.max(1, Math.ceil(forwardAtOne.netOtd)));
    const shortfall = round2(Math.max(0.01, minBudgetNeeded - budget));
    return {
      feasible: false,
      targetOtdBudget: budget,
      fixedFloor,
      minBudgetNeeded,
      shortfall,
      maxSellingPrice: 0,
      forward: forwardAtZero,
    };
  };

  if (budget <= 0 || budget <= forwardAtZero.netOtd) {
    return makeInfeasible();
  }

  // Establish an upper bound in cents guaranteed to exceed the target budget
  const tradeIn = clampNonNegative(options.tradeInValue);
  const rebate = clampNonNegative(options.manufacturerRebate);
  const MAX_CENTS = 1_000_000_000_00; // $1B safety ceiling
  let hiCents = Math.max(
    100_000,
    Math.ceil((budget + tradeIn + rebate + 1000) * 100),
  );

  while (
    hiCents < MAX_CENTS &&
    calculateOtdPrice({ ...options, sellingPrice: hiCents / 100 }).netOtd <= budget + 1e-9
  ) {
    hiCents = Math.min(MAX_CENTS, hiCents * 2);
  }

  // Binary search for the largest integer cent value where netOtd <= budget
  let loCents = 0;
  while (loCents < hiCents) {
    const midCents = Math.floor((loCents + hiCents + 1) / 2);
    const probe = calculateOtdPrice({ ...options, sellingPrice: midCents / 100 });
    if (probe.netOtd <= budget + 1e-9) {
      loCents = midCents;
    } else {
      hiCents = midCents - 1;
    }
  }

  if (loCents <= 0) {
    return makeInfeasible();
  }

  const maxSellingPrice = round2(loCents / 100);
  const forward = calculateOtdPrice({ ...options, sellingPrice: maxSellingPrice });

  return {
    feasible: true,
    targetOtdBudget: budget,
    fixedFloor,
    minBudgetNeeded: 0,
    shortfall: 0,
    maxSellingPrice,
    forward,
  };
}
