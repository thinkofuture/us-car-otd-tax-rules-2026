# 2026 US 50-State (+ DC) Car Out-the-Door (OTD) Tax Rules & Reverse Budget Solver

Machine-readable **2026 US automotive sales tax rates, statutory dealer documentation fee caps, trade-in tax credit rules, and manufacturer rebate taxability** across all **50 US states + District of Columbia** (JSON & CSV), paired with a zero-dependency JavaScript OTD calculator and binary-search **Budget → Max Vehicle Price** reverse solver.

> **Interactive calculator & deal-sheet builder:** Compare dealer quotes, detect doc-fee cap violations, and generate counter-offer emails live in your browser on **[CarDealSheet](https://cardealsheet.com/)** — 100% free, no login required.

---

## Why US Car Out-the-Door (OTD) Math Breaks Generic Calculators

A flat `price × sales_tax_rate` formula fails in nearly half the United States. State DMV and revenue statutes apply special tax bases, hard caps, trade-in exclusions, and fee-taxability rules that can swing an OTD quote by **$500 to $3,500+**.

### Key Special State Rules (2026 Quick Reference)

| State | Special Tax / Fee Rule (2026) | Trade-In Tax Credit | Statutory Doc Fee Cap |
| :--- | :--- | :--- | :--- |
| **Georgia (`GA`)** | **7.0% one-time TAVT** (Title Ad Valorem Tax; no local tax; replaces sales & annual ad valorem tax; doc fee taxable; OEM rebates reduce TAVT on new retail sales only per Form MV-7D) | Full | Uncapped (`O.C.G.A. § 48-5C-1`) |
| **North Carolina (`NC`)** | **3.0% flat Highway Use Tax (HUT)** (no local auto tax; doc fee & rebates taxable) | Full | Uncapped (`N.C.G.S. § 20-101.1`) |
| **South Carolina (`SC`)** | **5.0% Infrastructure Maintenance Fee capped at $500 max** (no local tax; above $10,000 net price, trade-in saves $0 extra tax) | Full (bounded by $500 tax cap) | Uncapped (`S.C. Code § 37-2-307`) |
| **Florida (`FL`)** | **6.0% state tax + county discretionary surtax on first $5,000 only** (e.g., 1% county surtax = `$50` max; manufacturer rebates & doc fee taxable) | Full | Uncapped (`Fla. Stat. § 501.976`) |
| **Delaware (`DE`)** | **0% general sales tax, but 5.25% DMV Document Fee** (HB 164, effective Oct 2025; doc fee exempt; rebates reduce base) | Full | Uncapped (`30 Del. C. § 3002`) |
| **Oregon (`OR`)** | **0.5% Vehicle Privilege Tax on NEW vehicles only** (`0%` on used vehicles; rebates reduce base; doc fee exempt) | None (`$0`) | `$250` electronic / `$200` paper (`ORS 822.043`) |
| **California (`CA`)** | **7.25% state + local district tax**; manufacturer rebates & doc fee taxed | **None (`$0`)** | **`$85` hard cap** (`Cal. Veh. Code § 4456.5`) |
| **Michigan (`MI`)** | **6.0% flat state sales tax**; rebates & doc fee taxed | **Capped at `$12,000`** (2026) | **`$280` or 5%** (`MCL 492.118`) |
| **Ohio (`OH`)** | **5.75% state + county tax**; rebates reduce base; statutory doc fee exempt (`R.C. 5739.02(B)(59)`) | **New cars only** (`$0` on used) | **`$398` or 10%** (`ORC §§ 4517.261 & 1317.07`) |
| **Texas (`TX`)** | **6.25% flat Motor Vehicle Tax** (ignores local sales tax; rebates reduce base; doc fee exempt) | Full | **`$225` OCCC safe harbor** (`Tex. Fin. Code § 348.006`) |

---

## Included Files

- [`data/us-car-tax-rules-2026.json`](./data/us-car-tax-rules-2026.json) — Complete structured 2026 rules for all 50 US states + DC (`51` jurisdictions), including `taxModel`, `stateTaxRatePct`, `allowsLocalTax`, `defaultLocalTaxRatePct`, `localSurtaxBaseCap`, `maxTaxCap`, `minTax`, `tradeInTaxCredit`, `tradeInCreditCap`, `rebateReducesTax`, `docFeeTaxable`, `docFeeCapType`, `docFeeCap`, `docFeePaperCap`, `docFeeCapPct`, `docFeeAuthority`, and official state DMV/DOR reference URLs.
- [`data/us-car-tax-rules-2026.csv`](./data/us-car-tax-rules-2026.csv) — Flat spreadsheet version of all 51 jurisdictions ready for Excel, Google Sheets, pandas, or SQL imports.
- [`src/otd.mjs`](./src/otd.mjs) — Zero-dependency ESM pure calculation engine exporting `calculateOtdPrice(input)`, binary-search reverse solver `solveMaxVehiclePrice(targetOtdBudget, options)`, `getStateRule`, `getEffectiveDocFeeCap`, and `getTradeInCredit`.
- [`test/otd.test.mjs`](./test/otd.test.mjs) — Automated test suite (`node:test` + `node:assert/strict`) covering dataset integrity, CA/SC/GA/FL/MI/OH/OR/DE/NC/TX/VA edge cases, and binary-search reverse budget precision.

---

## Quick Start & Tests

Requires **Node.js 18+** (zero external npm dependencies):

```bash
npm test
# or directly:
node --test
```

### Forward OTD Calculation & Binary-Search Budget Reverse Solver

```js
import {
  calculateOtdPrice,
  solveMaxVehiclePrice,
  getStateRule,
} from './src/otd.mjs';

// 1. Forward OTD estimate: Florida ($32,000 new car, 1% county surtax capped on first $5,000)
const flQuote = calculateOtdPrice({
  stateCode: 'FL',
  vehicleCondition: 'new',
  sellingPrice: 32000,
  manufacturerRebate: 1000,
  tradeInValue: 8000,
  tradeInPayoff: 10000, // $2,000 negative equity rolled in
  localTaxRatePct: 1.0,
  dealerDocFee: 999,
  titleAndRegistrationFee: 450,
});

console.log({
  taxableBase: flQuote.taxableBase,         // 24999 (FL taxes OEM rebates)
  stateTax: flQuote.stateTax,               // 1499.94
  localTax: flQuote.localTax,               // 50 (1% capped on first $5,000)
  totalTax: flQuote.totalTax,               // 1549.94
  netOtd: flQuote.netOtd,                   // 35998.94
  tradeInTaxSavings: flQuote.tradeInTaxSavings, // 480
});

// 2. Binary-search Reverse Solver: Max selling price for a hard $35,000 OTD budget in California
const caBudget = solveMaxVehiclePrice(35000, {
  stateCode: 'CA',
  vehicleCondition: 'new',
  localTaxRatePct: 1.5,
  dealerDocFee: 85,
  titleAndRegistrationFee: 520,
  tradeInValue: 5000,
  tradeInPayoff: 2000,
});

console.log({
  feasible: caBudget.feasible,                 // true
  maxSellingPrice: caBudget.maxSellingPrice,   // 34379.36
  verifiedNetOtd: caBudget.forward.netOtd,     // 35000 (<= budget to the exact cent)
});

// 3. Inspect any state's statutory rules
console.log(getStateRule('MI'));
```

---

## Interactive Calculators & 2026 Car Buying Tools

Explore live state-by-state interactive tools built on top of this dataset at **[CarDealSheet](https://cardealsheet.com/)**:

- **Out-the-Door (OTD) Car Price & Reverse Budget Calculator:** https://cardealsheet.com/
- **Dealer Doc Fee Caps by State (2026 50-State Table):** https://cardealsheet.com/dealer-doc-fee-by-state
- **Trade-In Tax Credit Calculator (Trade-In vs. Private Sale Break-Even):** https://cardealsheet.com/trade-in-tax-credit-calculator
- **Car Lease Buyout OTD & Equity Calculator:** https://cardealsheet.com/car-lease-buyout-calculator
- **2025–2028 Auto Loan Interest Tax Deduction Calculator (OBBBA):** https://cardealsheet.com/auto-loan-interest-tax-deduction-calculator

---

## Disclaimer

Data is compiled from official state Department of Revenue and DMV statutory schedules for 2026 for informational and estimation purposes. Local municipal/county surtaxes, EV surcharges, luxury tiers (e.g., CT above $50,000; NJ above $45,000), and county registration fees vary by buyer registration address. Always confirm final figures on an itemized buyer's order.

## License

[MITNC-1.0](./LICENSE) © 2026 BangHua Yang
