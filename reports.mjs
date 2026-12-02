import { calculate, resolveHouseUsage, resolveVatRate, TIERS } from "./calculator.mjs";

export const SPREADSHEET_ID = "1CAjPz8jYCXYy3fXKOihrSJ_iLyJjigI0Qo7MzB-cBxc";
export const SPREADSHEET_URL = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;

export function validateDeleteRequest(request) {
  if (!request || typeof request.period !== "string" ||
      !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(request.period) ||
      typeof request.expectedRevision !== "string" ||
      !request.expectedRevision.trim() || request.expectedRevision.length > 100) {
    throw new Error("Thiếu kỳ hoặc phiên bản báo cáo cần xóa. Tải lại lịch sử trước khi xóa.");
  }
  return { period: request.period, expectedRevision: request.expectedRevision };
}

export function buildReport(inputs) {
  if (!inputs || typeof inputs !== "object") throw new Error("Thiếu dữ liệu báo cáo.");
  if (typeof inputs.period !== "string" || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(inputs.period)) {
    throw new Error("Vui lòng chọn tháng báo cáo hợp lệ.");
  }
  const text = (key, max, fallback = "") => {
    const value = inputs[key] ?? "";
    if (typeof value !== "string" || value.length > max) throw new Error(`Thông tin ${key} không hợp lệ.`);
    return value.trim() || fallback;
  };
  const reading = (key, optional = false) => {
    const value = inputs[key];
    if (optional && (value === "" || value === null || value === undefined)) return null;
    if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") {
      throw new Error("Vui lòng nhập số điện của cả hai nhà.");
    }
    if (typeof value === "string" && !/^\d+(\.\d+)?$/.test(value)) throw new Error("Số điện không hợp lệ.");
    return Number(value);
  };
  const modes = { A: inputs.modeA ?? "direct", B: inputs.modeB ?? "direct" };
  const usageFor = (house) => resolveHouseUsage({
    mode: modes[house], usage: inputs[`usage${house}`],
    previous: inputs[`previous${house}`], current: inputs[`current${house}`],
  });
  const a = usageFor("A");
  const b = usageFor("B");
  const meter = reading("meter", true);
  const vat = resolveVatRate(inputs.vatPercent);
  return {
    version: 1,
    period: inputs.period,
    inputs: {
      period: inputs.period, nameA: text("nameA", 60, "Nhà A"),
      nameB: text("nameB", 60, "Nhà B"), note: text("note", 120),
      usageA: String(a), usageB: String(b), meter: meter === null ? "" : String(meter),
      modeA: modes.A, modeB: modes.B,
      previousA: modes.A === "readings" ? String(Number(inputs.previousA)) : "",
      currentA: modes.A === "readings" ? String(Number(inputs.currentA)) : "",
      previousB: modes.B === "readings" ? String(Number(inputs.previousB)) : "",
      currentB: modes.B === "readings" ? String(Number(inputs.currentB)) : "",
    },
    tariff: { households: 1, vat, tiers: TIERS.map(({ capacity, price }) => ({ capacity: Number.isFinite(capacity) ? capacity : null, price })) },
    result: calculate(a, b, meter, vat),
  };
}

export function validateEndpoint(value) {
  if (typeof value !== "string" || !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(value)) {
    throw new Error("Cần URL triển khai Apps Script dạng https://script.google.com/macros/s/…/exec.");
  }
  return value;
}

export async function callSheet(config, action, data = {}, fetchImpl = fetch) {
  if (!config?.endpoint) throw new Error("Chưa kết nối Google Sheets. Hãy thực hiện thiết lập bên dưới.");
  validateEndpoint(config.endpoint);
  let response;
  try {
    response = await fetchImpl(config.endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, token: config.token, ...data }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error("Không nhận được xác nhận từ Google. Nếu đang lưu, hãy tải lại lịch sử để kiểm tra trước khi thử lại.");
  }
  if (!response.ok) throw new Error("Google từ chối kết nối. Kiểm tra quyền triển khai Apps Script.");
  let payload;
  try { payload = await response.json(); } catch {
    throw new Error("Google không trả về JSON. Kiểm tra URL /exec và quyền truy cập của bản triển khai.");
  }
  if (payload?.ok !== true) {
    const error = new Error(typeof payload?.error === "string" ? payload.error : "Google chưa xác nhận thao tác.");
    error.code = payload?.code;
    throw error;
  }
  if (!payload.data || typeof payload.data !== "object") throw new Error("Phản hồi Google không hợp lệ.");
  return payload.data;
}
