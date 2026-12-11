import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  US_CAR_TAX_DATASET_2026,
  US_CAR_TAX_RULES_2026,
  RULES_BY_STATE,
  calculateOtdPrice,
  getEffectiveDocFeeCap,
  getStateRule,
  getTradeInCredit,
  round2,
  solveMaxVehiclePrice,
} from '../src/otd.mjs';

test('1. Dataset integrity: 51 jurisdictions (50 states + DC) with JSON & CSV parity', () => {
  assert.equal(US_CAR_TAX_DATASET_2026.jurisdictionCount, 51);
  assert.equal(US_CAR_TAX_RULES_2026.length, 51);
  assert.equal(Object.keys(RULES_BY_STATE).length, 51);
  assert.ok(RULES_BY_STATE.DC);

  for (const rule of US_CAR_TAX_RULES_2026) {
    assert.equal(rule.lastVerifiedYear, 2026);
    assert.match(rule.code, /^[A-Z]{2}$/);
    assert.match(rule.officialSourceUrl, /^https:\/\//);
    if (!rule.allowsLocalTax) {
      assert.equal(rule.defaultLocalTaxRatePct, 0);
    }
  }

  const csvRaw = readFileSync(
    new URL('../data/us-car-tax-rules-2026.csv', import.meta.url),
    'utf8',
  ).trim();
  const csvLines = csvRaw.split('\n');
  assert.equal(csvLines.length, 52, 'CSV should have 1 header row + 51 jurisdiction rows');
});

test('2. California (CA): $85 statutory doc cap violation & $0 trade-in tax credit', () => {
  const compliant = calculateOtdPrice({
    stateCode: 'CA',
    vehicleCondition: 'used',
    sellingPrice: 38000,
    manufacturerRebate: 2000,
    tradeInValue: 12000,
    tradeInPayoff: 0,
    localTaxRatePct: 1.5,
    dealerDocFee: 85,
    titleAndRegistrationFee: 520,
    taxableAddOns: 500,
    nonTaxableAddOns: 0,
  });

  assert.equal(compliant.tradeInTaxCreditApplied, 0);
  assert.equal(compliant.taxableBase, 38585);
  assert.equal(compliant.stateTax, 2797.41);
  assert.equal(compliant.localTax, 578.78);
  assert.equal(compliant.totalTax, 3376.19);
  assert.equal(compliant.grossOtd, 40481.19);
  assert.equal(compliant.netOtd, 28481.19);
  assert.equal(compliant.tradeInTaxSavings, 0);
  assert.equal(compliant.docFeeCapWarning.exceeded, false);

  const overCap = calculateOtdPrice({
    stateCode: 'CA',
    vehicleCondition: 'used',
    sellingPrice: 38000,
    localTaxRatePct: 1.5,
    dealerDocFee: 499,
    titleAndRegistrationFee: 520,
  });

  assert.equal(overCap.docFeeCapWarning.exceeded, true);
  assert.equal(overCap.docFeeCapWarning.capAmount, 85);
  assert.equal(overCap.docFeeCapWarning.overCapBy, 414);
  assert.equal(overCap.docFeeCapWarning.severity, 'violation');
});

test('3. South Carolina (SC): 5% Infrastructure Maintenance Fee capped at $500 max', () => {
  const aboveCap = calculateOtdPrice({
    stateCode: 'SC',
    vehicleCondition: 'used',
    sellingPrice: 42000,
    tradeInValue: 10000,
    dealerDocFee: 499,
    titleAndRegistrationFee: 55,
  });

  assert.equal(aboveCap.taxableBase, 32000);
  assert.equal(aboveCap.stateTax, 500);
  assert.equal(aboveCap.localTax, 0);
  assert.equal(aboveCap.totalTax, 500);
  assert.equal(aboveCap.grossOtd, 43054);
  assert.equal(aboveCap.netOtd, 33054);
  assert.equal(aboveCap.tradeInTaxSavings, 0);

  // Below $10,000 net base, trade-in does reduce tax below the $500 cap
  const belowCap = calculateOtdPrice({
    stateCode: 'SC',
    vehicleCondition: 'used',
    sellingPrice: 9000,
    tradeInValue: 3000,
    dealerDocFee: 499,
    titleAndRegistrationFee: 55,
  });

  assert.equal(belowCap.taxableBase, 6000);
  assert.equal(belowCap.totalTax, 300);
  assert.equal(belowCap.tradeInTaxSavings, 150);
});

test('4. Georgia (GA): 7.0% one-time TAVT (doc fee taxed, OEM rebate reduces TAVT on NEW retail sales only per Form MV-7D)', () => {
  const resNew = calculateOtdPrice({
    stateCode: 'GA',
    vehicleCondition: 'new',
    sellingPrice: 30000,
    manufacturerRebate: 1000,
    tradeInValue: 5000,
    localTaxRatePct: 3.0, // Must be ignored in GA
    dealerDocFee: 699,
    titleAndRegistrationFee: 40,
  });

  assert.equal(resNew.effectiveLocalPct, 0);
  // New vehicle: 30000 + 699 - 1000 - 5000 = 24699
  assert.equal(resNew.taxableBase, 24699);
  assert.equal(resNew.stateTax, 1728.93);
  assert.equal(resNew.localTax, 0);
  assert.equal(resNew.totalTax, 1728.93);
  assert.equal(resNew.grossOtd, 31467.93);
  assert.equal(resNew.netOtd, 26467.93);
  assert.equal(resNew.tradeInTaxSavings, 350);

  // Used vehicle: Form MV-7D disallows manufacturer rebate deduction on used retail sales
  const resUsed = calculateOtdPrice({
    stateCode: 'GA',
    vehicleCondition: 'used',
    sellingPrice: 30000,
    manufacturerRebate: 1000,
    tradeInValue: 5000,
    localTaxRatePct: 3.0,
    dealerDocFee: 699,
    titleAndRegistrationFee: 40,
  });

  assert.equal(resUsed.taxableBase, 25699);
  assert.equal(resUsed.totalTax, 1798.93);
  assert.equal(resUsed.netOtd, 26537.93);
});

test('5. Florida (FL): 6% state tax + county surtax capped on first $5,000, OEM rebate taxed + negative equity', () => {
  const res = calculateOtdPrice({
    stateCode: 'FL',
    vehicleCondition: 'new',
    sellingPrice: 32000,
    manufacturerRebate: 1000,
    tradeInValue: 8000,
    tradeInPayoff: 10000,
    localTaxRatePct: 1.0,
    dealerDocFee: 999,
    titleAndRegistrationFee: 450,
  });

  assert.equal(res.tradeInTaxCreditApplied, 8000);
  // FL taxes manufacturer rebates (FLHSMV TL-08 / Rule 12A-1.018): 32000 + 999 - 8000 = 24999
  assert.equal(res.taxableBase, 24999);
  assert.equal(res.stateTax, 1499.94);
  assert.equal(res.localTax, 50); // 1% of $5,000 cap
  assert.equal(res.totalTax, 1549.94);
  assert.equal(res.grossOtd, 33998.94);
  assert.equal(res.netTradeEquity, -2000);
  assert.equal(res.netOtd, 35998.94);
  assert.equal(res.tradeInTaxSavings, 480);
});

test('6. Michigan (MI): 2026 trade-in tax credit capped at $12,000 & percent-or-cap doc fee', () => {
  const res = calculateOtdPrice({
    stateCode: 'MI',
    vehicleCondition: 'new',
    sellingPrice: 36000,
    tradeInValue: 20000,
    dealerDocFee: 280,
    titleAndRegistrationFee: 195,
  });

  assert.equal(res.tradeInTaxCreditApplied, 12000);
  // Taxable base = 36000 + 280 (doc fee taxable) - 12000 (capped trade-in) = 24280
  assert.equal(res.taxableBase, 24280);
  assert.equal(res.stateTax, 1456.8);
  assert.equal(res.totalTax, 1456.8);
  assert.equal(res.tradeInTaxSavings, 720); // 6% of $12,000 cap
  assert.equal(res.docFeeCapWarning.exceeded, false);

  // On a $4,000 used vehicle, MI's 5% rule caps doc fee at $200 instead of $280
  assert.equal(getEffectiveDocFeeCap('MI', 4000), 200);
  const lowPrice = calculateOtdPrice({
    stateCode: 'MI',
    vehicleCondition: 'used',
    sellingPrice: 4000,
    dealerDocFee: 280,
  });
  assert.equal(lowPrice.docFeeCapWarning.exceeded, true);
  assert.equal(lowPrice.docFeeCapWarning.capAmount, 200);
  assert.equal(lowPrice.docFeeCapWarning.overCapBy, 80);
});

test('7. Ohio (OH): trade-in tax credit applies ONLY to new cars ($0 on used)', () => {
  const common = {
    stateCode: 'OH',
    sellingPrice: 30000,
    tradeInValue: 10000,
    localTaxRatePct: 1.5,
    dealerDocFee: 398, // Exempt in OH
    titleAndRegistrationFee: 75,
  };

  const newCar = calculateOtdPrice({ ...common, vehicleCondition: 'new' });
  assert.equal(newCar.tradeInTaxCreditApplied, 10000);
  assert.equal(newCar.taxableBase, 20000);
  assert.equal(newCar.totalTax, 1450); // 7.25% of $20,000
  assert.equal(newCar.tradeInTaxSavings, 725);

  const usedCar = calculateOtdPrice({ ...common, vehicleCondition: 'used' });
  assert.equal(usedCar.tradeInTaxCreditApplied, 0);
  assert.equal(usedCar.taxableBase, 30000);
  assert.equal(usedCar.totalTax, 2175); // 7.25% of $30,000
  assert.equal(usedCar.tradeInTaxSavings, 0);
});

test('8. Oregon (OR): 0.5% Vehicle Privilege Tax on new vehicles vs 0% on used', () => {
  const base = {
    stateCode: 'OR',
    sellingPrice: 36000,
    tradeInValue: 10000,
    dealerDocFee: 250,
    titleAndRegistrationFee: 280,
  };

  const newCar = calculateOtdPrice({ ...base, vehicleCondition: 'new' });
  assert.equal(newCar.taxableBase, 36000);
  assert.equal(newCar.totalTax, 180);
  assert.equal(newCar.grossOtd, 36710);
  assert.equal(newCar.netOtd, 26710);
  assert.equal(newCar.docFeeCapWarning.exceeded, false);

  const usedCar = calculateOtdPrice({ ...base, vehicleCondition: 'used' });
  assert.equal(usedCar.taxableBase, 0);
  assert.equal(usedCar.totalTax, 0);
  assert.equal(usedCar.grossOtd, 36530);
  assert.equal(usedCar.netOtd, 26530);
});

test('9. Special state models: DE 5.25% DMV Doc Fee, NC 3.0% HUT, TX OCCC safe harbor, VA $75 min tax', () => {
  const de = calculateOtdPrice({
    stateCode: 'DE',
    sellingPrice: 30000,
    tradeInValue: 8000,
    manufacturerRebate: 1000,
    dealerDocFee: 499, // Exempt from DE 5.25% DMV Document Fee
    titleAndRegistrationFee: 95,
  });
  assert.equal(de.taxableBase, 21000);
  assert.equal(de.totalTax, 1102.5);

  const nc = calculateOtdPrice({
    stateCode: 'NC',
    sellingPrice: 35000,
    tradeInValue: 5000,
    dealerDocFee: 699, // Taxed in NC HUT
    titleAndRegistrationFee: 130,
  });
  assert.equal(nc.taxableBase, 30699);
  assert.equal(nc.totalTax, 920.97);

  const tx = calculateOtdPrice({
    stateCode: 'TX',
    sellingPrice: 35000,
    localTaxRatePct: 2.0, // Ignored in TX
    dealerDocFee: 350, // Above $225 safe harbor
    titleAndRegistrationFee: 185,
  });
  assert.equal(tx.effectiveLocalPct, 0);
  assert.equal(tx.docFeeCapWarning.exceeded, true);
  assert.equal(tx.docFeeCapWarning.severity, 'warning');
  assert.equal(tx.docFeeCapWarning.overCapBy, 125);

  const vaSmall = calculateOtdPrice({
    stateCode: 'VA',
    sellingPrice: 1000,
    dealerDocFee: 0,
    titleAndRegistrationFee: 75,
  });
  assert.equal(vaSmall.totalTax, 75); // $75 statutory minimum SUT
});

test('10. Binary-search reverse solver (solveMaxVehiclePrice) precision across special tax regimes', () => {
  const scenarios = [
    {
      name: 'CA standard + local + no trade-in credit',
      budget: 35000,
      options: {
        stateCode: 'CA',
        vehicleCondition: 'new',
        localTaxRatePct: 1.5,
        dealerDocFee: 85,
        titleAndRegistrationFee: 520,
        tradeInValue: 5000,
        tradeInPayoff: 2000,
      },
    },
    {
      name: 'FL $5,000 county surtax cap',
      budget: 38000,
      options: {
        stateCode: 'FL',
        vehicleCondition: 'new',
        localTaxRatePct: 1.0,
        dealerDocFee: 999,
        titleAndRegistrationFee: 450,
        manufacturerRebate: 1000,
        tradeInValue: 8000,
        tradeInPayoff: 10000,
      },
    },
    {
      name: 'SC $500 max tax cap',
      budget: 33054,
      options: {
        stateCode: 'SC',
        vehicleCondition: 'used',
        dealerDocFee: 499,
        titleAndRegistrationFee: 55,
        tradeInValue: 10000,
      },
    },
    {
      name: 'GA 7.0% TAVT',
      budget: 26537.93,
      options: {
        stateCode: 'GA',
        vehicleCondition: 'new',
        manufacturerRebate: 1000,
        tradeInValue: 5000,
        dealerDocFee: 699,
        titleAndRegistrationFee: 40,
      },
    },
    {
      name: 'MI $12,000 trade-in cap',
      budget: 25000,
      options: {
        stateCode: 'MI',
        vehicleCondition: 'new',
        tradeInValue: 18000,
        tradeInPayoff: 4000,
        dealerDocFee: 280,
        titleAndRegistrationFee: 195,
      },
    },
    {
      name: 'OH used (no trade-in credit)',
      budget: 28000,
      options: {
        stateCode: 'OH',
        vehicleCondition: 'used',
        localTaxRatePct: 1.5,
        tradeInValue: 7000,
        dealerDocFee: 398,
        titleAndRegistrationFee: 75,
      },
    },
    {
      name: 'OR 0.5% new privilege tax',
      budget: 26710,
      options: {
        stateCode: 'OR',
        vehicleCondition: 'new',
        tradeInValue: 10000,
        dealerDocFee: 250,
        titleAndRegistrationFee: 280,
      },
    },
  ];

  for (const sc of scenarios) {
    const solved = solveMaxVehiclePrice(sc.budget, sc.options);
    assert.equal(solved.feasible, true, `${sc.name} should be feasible`);
    assert.ok(
      solved.forward.netOtd <= sc.budget + 1e-9,
      `${sc.name}: solved OTD ${solved.forward.netOtd} exceeded budget ${sc.budget}`,
    );
    assert.ok(
      sc.budget - solved.forward.netOtd <= 0.02,
      `${sc.name}: solved OTD ${solved.forward.netOtd} was more than $0.02 below budget ${sc.budget}`,
    );

    // Adding $0.01 to maxSellingPrice must strictly exceed the budget
    const nextCent = calculateOtdPrice({
      ...sc.options,
      sellingPrice: round2(solved.maxSellingPrice + 0.01),
    });
    assert.ok(
      nextCent.netOtd > sc.budget,
      `${sc.name}: price + $0.01 (${nextCent.netOtd}) should exceed budget ${sc.budget}`,
    );
  }
});

test('11. Reverse solver infeasible budget detection & input validation', () => {
  const infeasible = solveMaxVehiclePrice(500, {
    stateCode: 'FL',
    dealerDocFee: 999,
    titleAndRegistrationFee: 450,
  });

  assert.equal(infeasible.feasible, false);
  assert.equal(infeasible.maxSellingPrice, 0);
  assert.ok(infeasible.shortfall > 0);
  assert.ok(infeasible.minBudgetNeeded > 500);

  // VA $75 minTax triggers infeasibility for a $50 budget
  const vaInfeasible = solveMaxVehiclePrice(50, {
    stateCode: 'VA',
    dealerDocFee: 0,
    titleAndRegistrationFee: 0,
  });
  assert.equal(vaInfeasible.feasible, false);

  // Case-insensitive lookup and invalid code rejection
  assert.equal(getStateRule('ca').code, 'CA');
  assert.equal(getTradeInCredit('MI', 'new', 15000), 12000);
  assert.throws(() => getStateRule('XX'), /Unknown US state/);
  assert.throws(
    () => calculateOtdPrice({ stateCode: 'TX', vehicleCondition: 'certified', sellingPrice: 20000 }),
    /Invalid vehicleCondition/,
  );
});
