// Both households share one residential allowance.
export const TIERS = [
  { capacity: 100, price: 1901 },
  { capacity: 100, price: 2289 },
  { capacity: 200, price: 2894 },
  { capacity: 300, price: 3456 },
  { capacity: Infinity, price: 3844 },
];
export const DEFAULT_VAT_PERCENT = 8;

export function resolveVatRate(percent = DEFAULT_VAT_PERCENT) {
  const value = typeof percent === "string" && /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(percent.trim())
    ? Number(percent) : percent;
  if (!Number.isFinite(value) || value < 0 || value > 100 || Number(value.toFixed(2)) !== value) {
    throw new Error("VAT phải từ 0% đến 100%, tối đa 2 chữ số thập phân.");
  }
  return value / 100;
}

export function resolveHouseUsage({ mode = "direct", usage, previous, current }) {
  const invalid = (message, field, code = "INVALID") => {
    const error = new Error(message);
    error.field = field;
    error.code = code;
    throw error;
  };
  const parse = (value, field, label, isReading = false) => {
    if (value === undefined || value === null || String(value).trim() === "") {
      invalid(`Vui lòng nhập ${label}.`, field, "MISSING");
    }
    if ((typeof value !== "number" && typeof value !== "string") ||
        (typeof value === "string" && !/^\d+(\.\d+)?$/.test(value)) ||
        !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1e9) {
      invalid(`${label} phải là số từ 0 đến 1.000.000.000.`, field);
    }
    const number = Number(value);
    if (isReading && ((typeof value === "string" && !/^\d+(\.\d{1,2})?$/.test(value)) ||
        Math.abs(number * 100 - Math.round(number * 100)) > 0.00002)) {
      invalid(`${label} chỉ được có tối đa 2 chữ số thập phân.`, field);
    }
    return number;
  };
  if (mode === "direct") return parse(usage, "usage", "điện năng tiêu thụ");
  if (mode !== "readings") invalid("Cách nhập số điện không hợp lệ.", "mode");
  const before = parse(previous, "previous", "chỉ số công tơ tháng trước", true);
  const after = parse(current, "current", "chỉ số công tơ tháng này", true);
  if (after < before) {
    invalid("Chỉ số tháng này không được nhỏ hơn tháng trước. Nếu thay hoặc quay vòng công tơ, hãy nhập trực tiếp số kWh đã đối soát.", "current");
  }
  // Subtract hundredths as integers to avoid 100.3 - 100.1 floating-point drift.
  return (Math.round(after * 100) - Math.round(before * 100)) / 100;
}

export function billDetails(result) {
  const lossShare = result.lossCost / 2;
  return {
    tiers: result.rows.map((row) => ({
      aCost: row.a * row.price,
      bCost: row.b * row.price,
      lossCost: row.loss * row.price,
    })),
    lossShare,
    // Include final rounding in the displayed tax so each column reconciles.
    aTaxAndRounding: result.aTotal - result.costs[0] - lossShare,
    bTaxAndRounding: result.bTotal - result.costs[1] - lossShare,
  };
}

export function electricityCost(kwh) {
  if (!Number.isFinite(kwh) || kwh < 0) throw new Error("Số điện phải là số không âm.");
  let remaining = kwh;
  return TIERS.reduce((total, tier) => {
    const used = Math.min(remaining, tier.capacity);
    remaining -= used;
    return total + used * tier.price;
  }, 0);
}

export function calculate(a, b, meter = null, vat = DEFAULT_VAT_PERCENT / 100) {
  if (!Number.isFinite(vat) || vat < 0 || vat > 1) {
    throw new Error("Thuế suất VAT không hợp lệ.");
  }
  for (const value of [a, b, ...(meter === null ? [] : [meter])]) {
    if (!Number.isFinite(value) || value < 0 || value > 1e9) {
      throw new Error("Số điện phải từ 0 đến 1.000.000.000 kWh.");
    }
  }
  const sum = a + b;
  if (meter !== null && meter + 1e-8 < sum) {
    throw new Error("Điện công tơ tổng không được nhỏ hơn tổng điện hai nhà. Hãy kiểm tra lại số liệu cùng kỳ.");
  }
  const totalKwh = meter === null ? sum : Math.max(meter, sum);
  const remaining = [a, b];
  const costs = [0, 0];
  let combinedRemaining = totalKwh;
  const rows = TIERS.map((tier, index) => {
    const available = Math.min(tier.capacity, remaining[0] + remaining[1]);
    let first = Math.min(remaining[0], available / 2);
    let second = Math.min(remaining[1], available / 2);
    // Transfer unused entitlement to the other household within this tier.
    let unused = available - first - second;
    const extraFirst = Math.min(remaining[0] - first, unused);
    first += extraFirst;
    unused -= extraFirst;
    second += Math.min(remaining[1] - second, unused);
    remaining[0] = Math.max(0, remaining[0] - first);
    remaining[1] = Math.max(0, remaining[1] - second);
    costs[0] += first * tier.price;
    costs[1] += second * tier.price;
    const tierTotal = Math.min(tier.capacity, combinedRemaining);
    combinedRemaining = Math.max(0, combinedRemaining - tierTotal);
    return {
      tier: index + 1, price: tier.price, capacity: tier.capacity,
      a: first, b: second, loss: Math.max(0, tierTotal - first - second),
    };
  });
  const subtotal = electricityCost(totalKwh);
  const lossCost = Math.max(0, subtotal - costs[0] - costs[1]);
  const total = Math.round(subtotal * (1 + vat));
  const aTotal = Math.round((costs[0] + lossCost / 2) * (1 + vat));
  return {
    rows, costs, subtotal, lossCost, total, aTotal, bTotal: total - aTotal,
    tax: total - subtotal, lossKwh: Math.max(0, totalKwh - sum), totalKwh,
    hasMeter: meter !== null,
  };
}
