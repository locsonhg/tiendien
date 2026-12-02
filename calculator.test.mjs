import test from "node:test";
import assert from "node:assert/strict";
import { calculate, electricityCost, billDetails, resolveHouseUsage, resolveVatRate } from "./calculator.mjs";

test("agreed example includes loss and 8% VAT", () => {
  const r = calculate(100, 150, 260);
  assert.deepEqual(r.costs, [209500, 354200]);
  assert.equal(r.lossCost, 28940);
  assert.equal(r.aTotal, 241888);
  assert.equal(r.bTotal, 398163);
  assert.equal(r.total, 640051);
  assert.deepEqual(r.rows.map(({ a, b, loss }) => [a, b, loss]), [[50, 50, 0], [50, 50, 0], [0, 50, 10], [0, 0, 0], [0, 0, 0]]);
});

test("unused low-tier capacity transfers to the other household", () => {
  const r = calculate(20, 150);
  assert.deepEqual(r.rows.slice(0, 2).map(({ a, b }) => [a, b]), [[20, 80], [0, 70]]);
  assert.equal(r.lossCost, 0);
  assert.equal(r.hasMeter, false);
});

test("a custom VAT rate applies to private electricity and the shared difference", () => {
  const result = calculate(100, 150, 260, resolveVatRate("10"));
  assert.equal(result.total, 651904);
  assert.equal(result.aTotal, 246367);
  assert.equal(result.bTotal, 405537);
  assert.equal(calculate(100, 150, 260, resolveVatRate("0")).total, result.subtotal);
  assert.equal(resolveVatRate("8.5"), .085);
});

test("loss crosses tiers after private consumption", () => {
  const r = calculate(45, 50, 210);
  assert.deepEqual(r.rows.map(({ loss }) => loss), [5, 100, 10, 0, 0]);
  assert.equal(r.lossCost, 5 * 1901 + 100 * 2289 + 10 * 2894);
});

test("zero usage and loss-only bills", () => {
  assert.equal(calculate(0, 0).total, 0);
  const r = calculate(0, 0, 100);
  assert.equal(r.aTotal, 102654);
  assert.equal(r.aTotal, r.bTotal);
  assert.equal(calculate(0, 200).aTotal, 0);
});

test("invalid and inconsistent readings are rejected", () => {
  for (const args of [[-1, 0], [NaN, 1], [Infinity, 1], [100, 150, 249], [1, 2, -1], [1e10, 1]]) {
    assert.throws(() => calculate(...args));
  }
  assert.throws(() => electricityCost(-1));
});

test("each shared-allowance tier boundary prices correctly", () => {
  for (const [boundary, cost, currentPrice, nextPrice] of [
    [100, 190100, 1901, 2289],
    [200, 419000, 2289, 2894],
    [400, 997800, 2894, 3456],
    [700, 2034600, 3456, 3844],
  ]) {
    assert.equal(electricityCost(boundary - 1), cost - currentPrice);
    assert.equal(electricityCost(boundary), cost);
    assert.equal(electricityCost(boundary + 1), cost + nextPrice);
  }
  assert.equal(electricityCost(1000), 2034600 + 300 * 3844);
});

test("fractional readings preserve allocations and reconcile rounded totals", () => {
  for (let i = 0; i < 1000; i++) {
    const a = ((i * 137) % 100000) / 100;
    const b = ((i * 263) % 100000) / 100;
    const loss = ((i * 17) % 1000) / 100;
    const r = calculate(a, b, a + b + loss);
    assert.equal(r.aTotal + r.bTotal, r.total);
    assert.ok(Math.abs(r.rows.reduce((sum, row) => sum + row.a, 0) - a) < 1e-7);
    assert.ok(Math.abs(r.rows.reduce((sum, row) => sum + row.b, 0) - b) < 1e-7);
    assert.ok(Math.abs(r.rows.reduce((sum, row) => sum + row.loss, 0) - loss) < 1e-7);
    assert.ok(Math.abs(r.costs[0] + r.costs[1] - electricityCost(a + b)) < 1e-6);
    for (const row of r.rows) assert.ok(row.a >= 0 && row.b >= 0 && row.loss >= 0);
  }
});

test("per-tier prices match the user's 45/65 kWh example with 11 kWh difference", () => {
  const result = calculate(45, 65, 121);
  const details = billDetails(result);
  assert.deepEqual(details.tiers[0], { aCost: 85545, bCost: 104555, lossCost: 0 });
  assert.deepEqual(details.tiers[1], { aCost: 0, bCost: 22890, lossCost: 25179 });
  assert.equal(details.lossShare, 12589.5);
  assert.equal(details.aTaxAndRounding, 7850.5);
  assert.equal(details.bTaxAndRounding, 11203.5);
  assert.equal(result.aTotal, 105985);
  assert.equal(result.bTotal, 151238);
  assert.equal(result.total, 257223);
});

test("tier money preserves fractional amounts and reconciles each final payment", () => {
  for (let i = 0; i < 500; i++) {
    const a = i * .13;
    const b = i * .27;
    const result = calculate(a, b, a + b + i * .01);
    const details = billDetails(result);
    for (const [key, cost] of [["aCost", result.costs[0]], ["bCost", result.costs[1]], ["lossCost", result.lossCost]]) {
      assert.ok(Math.abs(details.tiers.reduce((total, row) => total + row[key], 0) - cost) < 1e-6);
    }
    assert.ok(Math.abs(result.costs[0] + details.lossShare + details.aTaxAndRounding - result.aTotal) < 1e-7);
    assert.ok(Math.abs(result.costs[1] + details.lossShare + details.bTaxAndRounding - result.bTotal) < 1e-7);
  }
});

test("tier details use saved row prices, not the current tariff", () => {
  const saved = structuredClone(calculate(10, 20));
  saved.rows[0].price = 1234;
  assert.equal(billDetails(saved).tiers[0].aCost, 12340);
  assert.equal(billDetails(saved).tiers[0].bCost, 24680);
});

test("meter readings compute consumption, including zero and decimal readings", () => {
  assert.equal(resolveHouseUsage({ mode: "readings", previous: "1150", current: "1195" }), 45);
  assert.equal(resolveHouseUsage({ mode: "readings", previous: "2080", current: "2145" }), 65);
  assert.equal(resolveHouseUsage({ mode: "readings", previous: "0", current: "0" }), 0);
  assert.equal(resolveHouseUsage({ mode: "readings", previous: "100.10", current: "100.30" }), .2);
  assert.equal(resolveHouseUsage({ mode: "readings", previous: "999999999.99", current: "1000000000" }), .01);
});

test("direct entry keeps existing usage and ignores inactive meter readings", () => {
  assert.equal(resolveHouseUsage({ usage: "45", previous: "999", current: "1" }), 45);
  assert.equal(resolveHouseUsage({ mode: "direct", usage: "0" }), 0);
  assert.equal(resolveHouseUsage({ mode: "direct", usage: "0.123" }), .123);
});

test("meter readings reject missing values, backwards meters and unsupported precision", () => {
  for (const values of [
    { previous: "", current: "1195" }, { previous: "1150", current: "" },
    { previous: "1150", current: "1149" }, { previous: "-1", current: "100" },
    { previous: "1150", current: "1195.001" }, { previous: "NaN", current: "100" },
    { previous: "0x10", current: "100" }, { previous: true, current: "100" },
    { previous: "0", current: "1000000001" },
  ]) assert.throws(() => resolveHouseUsage({ mode: "readings", ...values }));
  assert.throws(() => resolveHouseUsage({ mode: "unknown", usage: "45" }));
  assert.throws(() => resolveHouseUsage({ mode: "readings", previous: "", current: "1" }),
    (error) => error.code === "MISSING" && error.field === "previous");
  assert.throws(() => resolveHouseUsage({ mode: "readings", previous: "10", current: "9" }),
    (error) => error.field === "current");
});
