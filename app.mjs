import { calculate, billDetails, resolveHouseUsage, resolveVatRate, TIERS, DEFAULT_VAT_PERCENT } from "./calculator.mjs";
import { HOUSEHOLD_A, HOUSEHOLD_B } from "./households.mjs";

const $ = (id) => document.getElementById(id);
const fields = ["period", "note", "usageA", "usageB", "meter",
  "modeA", "previousA", "currentA", "modeB", "previousB", "currentB"];
const storageKey = "chia-dien-v1";
const vatStorageKey = "chia-dien-vat-percent";
const vatInput = $("vat-percent");
let preferredVat = String(DEFAULT_VAT_PERCENT);
let reports = [];
let viewedReport = null;
let connected = false;
let canDeleteReports = false;
let cloudBusy = false;
const number = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const money = (value) => `${number.format(Math.round(value))} đ`;
const detailMoney = (value) => `${number.format(value)} đ`;
const kwh = (value) => `${number.format(value)} kWh`;
const now = new Date();
$("house-name-a").textContent = HOUSEHOLD_A;
$("house-name-b").textContent = HOUSEHOLD_B;
$("period").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
try {
  const savedVat = localStorage.getItem(vatStorageKey);
  if (savedVat !== null) {
    resolveVatRate(savedVat);
    preferredVat = String(Number(savedVat));
  }
} catch { /* Keep the default if storage or the saved value is invalid. */ }
vatInput.value = preferredVat;
try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  if (saved && typeof saved === "object") {
    fields.forEach((key) => {
      if (typeof saved[key] === "string") $(key).value = saved[key];
    });
  }
} catch { /* Storage can be unavailable in private browsing. */ }

function renderRows(result, tiers = TIERS) {
  const details = result ? billDetails(result) : null;
  const names = [$("result-name-a").textContent, $("result-name-b").textContent];
  const rows = tiers.flatMap((tier, index) => {
    const usage = result?.rows[index];
    const hasUsage = !!usage && usage.a + usage.b + usage.loss > 0;
    const limited = tier.capacity !== null && Number.isFinite(tier.capacity);
    const row = document.createElement("tr");
    row.className = hasUsage ? "tier-row active-tier" : "tier-row unused-tier";
    row.setAttribute("role", "row");
    const values = [
      ["", `Bậc ${index + 1}`],
      ["", limited ? kwh(tier.capacity) : "Không giới hạn"],
      ["", `${money(tier.price)}/kWh`],
      [names[0], usage ? kwh(usage.a) : "—", details?.tiers[index].aCost],
      [names[1], usage ? kwh(usage.b) : "—", details?.tiers[index].bCost],
      ["Chênh lệch công tơ", result?.hasMeter ? kwh(usage.loss) : "—", result?.hasMeter ? details.tiers[index].lossCost : undefined],
    ];
    values.forEach(([label, value, cost], column) => {
      const cell = document.createElement(column === 0 ? "th" : "td");
      if (column === 0) cell.scope = "row";
      cell.setAttribute("role", column === 0 ? "rowheader" : "cell");
      if (column >= 3) {
        const mobileLabel = document.createElement("span");
        mobileLabel.className = "tier-mobile-label";
        mobileLabel.setAttribute("aria-hidden", "true");
        mobileLabel.textContent = label;
        cell.append(mobileLabel);
      }
      const quantity = document.createElement("span");
      quantity.className = "tier-quantity";
      quantity.textContent = value;
      cell.append(quantity);
      if (cost !== undefined) {
        const amount = document.createElement("strong");
        amount.className = "tier-amount";
        amount.textContent = detailMoney(cost);
        cell.append(amount);
      }
      row.append(cell);
    });
    if (!usage || !limited) return [row];
    const half = tier.capacity / 2;
    const recipient = usage.a > usage.b ? 0 : 1;
    const transfer = Math.max(usage.a, usage.b) - half;
    if (transfer < 0.005) return [row];

    row.classList.add("has-transfer");
    const note = document.createElement("tr");
    note.className = "tier-transfer";
    note.setAttribute("role", "row");
    const cell = document.createElement("td");
    cell.colSpan = values.length;
    cell.setAttribute("role", "cell");
    cell.textContent = `Chia ${kwh(tier.capacity)} của bậc này, mỗi nhà được ${kwh(half)} ban đầu. ${kwh(transfer)} còn dư của ${names[1 - recipient]} được chuyển sang ${names[recipient]}.`;
    note.append(cell);
    return [row, note];
  });
  $("tier-rows").replaceChildren(...rows);
  const activeCount = $("tier-rows").querySelectorAll(".active-tier").length;
  $("tier-empty").hidden = activeCount > 0;
  $("tier-empty").textContent = result ? "Kỳ này chưa phát sinh điện ở bậc nào." : "Nhập số điện để xem các bậc phát sinh trong kỳ.";
  const toggle = $("tier-toggle");
  toggle.hidden = activeCount === tiers.length;
  if (toggle.hidden) toggle.setAttribute("aria-expanded", "false");
  updateTierVisibility(tiers.length);
}

function updateTierVisibility(tierCount) {
  const table = $("tier-table");
  const toggle = $("tier-toggle");
  const expanded = toggle.getAttribute("aria-expanded") === "true";
  table.classList.toggle("show-all-tiers", expanded);
  table.classList.toggle("no-visible-tiers", !expanded && !table.querySelector(".active-tier"));
  toggle.textContent = expanded ? "Chỉ hiện bậc có sử dụng" : `Hiện đủ ${tierCount} bậc`;
}

function clearResult() {
  ["total", "a-total", "b-total"].forEach((id) => $(id).textContent = "—");
  $("usage-summary-a").textContent = $("usage-summary-b").textContent = "";
  $("payment-detail").hidden = true;
  $("result-vat").hidden = true;
  $("result-caption").textContent = "Nhập số điện của hai nhà để bắt đầu.";
  renderRows(null);
}

function setResultNames(nameA, nameB) {
  $("result-name-a").textContent = $("table-name-a").textContent = $("payment-name-a").textContent = nameA;
  $("result-name-b").textContent = $("table-name-b").textContent = $("payment-name-b").textContent = nameB;
}

function update(showMissing = false, rememberVat = false) {
  viewedReport = null;
  $("saved-view").hidden = true;
  $("tariff-allowance").textContent = "1 định mức chung";
  setResultNames(HOUSEHOLD_A, HOUSEHOLD_B);
  $("error").hidden = true;
  for (const key of ["usageA", "usageB", "meter", "previousA", "currentA", "previousB", "currentB", "vat-percent"]) {
    $(key).removeAttribute("aria-invalid");
  }
  const usage = {};
  const errors = [];
  for (const house of ["A", "B"]) {
    const mode = $(`mode${house}`);
    if (!["direct", "readings"].includes(mode.value)) mode.value = "direct";
    const isReading = mode.value === "readings";
    $(`readings${house}`).hidden = !isReading;
    $(`previous${house}`).disabled = $(`current${house}`).disabled = !isReading;
    $(`previous${house}`).required = $(`current${house}`).required = isReading;
    $(`usage${house}`).readOnly = isReading;
    $(`usage${house}`).required = !isReading;
    $(`reading-formula${house}`).hidden = !isReading;
    try {
      usage[house] = resolveHouseUsage({
        mode: mode.value, usage: $(`usage${house}`).value,
        previous: $(`previous${house}`).value, current: $(`current${house}`).value,
      });
      if (isReading) {
        $(`usage${house}`).value = String(usage[house]);
        $(`reading-formula${house}`).textContent = `${number.format(Number($(`current${house}`).value))} − ${number.format(Number($(`previous${house}`).value))} = ${kwh(usage[house])} · Tự tính`;
      }
    } catch (error) {
      if (isReading) {
        $(`usage${house}`).value = "";
        $(`reading-formula${house}`).textContent = error.code === "MISSING"
          ? "Nhập đủ hai chỉ số để tự tính điện tiêu thụ."
          : "Kiểm tra lại chỉ số công tơ. Chưa tính điện tiêu thụ.";
      }
      errors.push({ error, house });
    }
  }
  try {
    localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(fields.map((key) => [key, $(key).value]))));
  } catch { /* Calculation works without persistent storage. */ }
  let vat;
  try {
    vat = resolveVatRate(vatInput.value);
  } catch (error) {
    clearResult();
    $("error").textContent = error.message;
    $("error").hidden = false;
    vatInput.setAttribute("aria-invalid", "true");
    if (showMissing) vatInput.focus();
    return;
  }
  if (rememberVat) {
    preferredVat = String(Number(vatInput.value));
    try { localStorage.setItem(vatStorageKey, preferredVat); } catch { /* Use this rate for the current session. */ }
  }
  if (errors.length) {
    clearResult();
    const issue = errors.find(({ error }) => error.code !== "MISSING") || errors[0];
    if (showMissing || issue.error.code !== "MISSING") {
      $("error").textContent = `Nhà ${issue.house}: ${issue.error.message}`;
      $("error").hidden = false;
      const invalid = $(`${issue.error.field}${issue.house}`);
      invalid?.setAttribute("aria-invalid", "true");
      if (showMissing) invalid?.focus();
    }
    return;
  }
  try {
    const a = usage.A;
    const b = usage.B;
    const result = calculate(a, b, $("meter").value === "" ? null : Number($("meter").value), vat);
    displayResult(result, a, b, vat);
    return true;
  } catch (error) {
    clearResult();
    $("error").textContent = error.message;
    $("error").hidden = false;
    $("meter").setAttribute("aria-invalid", "true");
  }
}

function displayResult(result, a, b, vat, tiers = TIERS) {
  const details = billDetails(result);
  const vatLabel = `VAT ${number.format(vat * 100)}%`;
  $("result-vat").textContent = `Gồm ${vatLabel}`;
  $("result-vat").hidden = false;
  $("tier-vat-label-a").textContent = $("tier-vat-label-b").textContent = `${vatLabel} và làm tròn`;
  $("total").textContent = money(result.total);
  $("a-total").textContent = money(result.aTotal);
  $("b-total").textContent = money(result.bTotal);
  $("usage-summary-a").textContent = kwh(a);
  $("usage-summary-b").textContent = kwh(b);
  $("result-caption").textContent = result.hasMeter
    ? `Công tơ tổng ghi ${kwh(result.totalKwh)}.`
    : "Đang tính theo điện riêng vì chưa có số công tơ tổng.";
  $("payment-detail").hidden = false;
  $("tier-cost-a").textContent = detailMoney(result.costs[0]);
  $("tier-cost-b").textContent = detailMoney(result.costs[1]);
  $("tier-share-a").textContent = $("tier-share-b").textContent = result.hasMeter ? detailMoney(details.lossShare) : "Chưa tính";
  $("tier-vat-a").textContent = detailMoney(details.aTaxAndRounding);
  $("tier-vat-b").textContent = detailMoney(details.bTaxAndRounding);
  $("meter-equation").textContent = result.hasMeter
    ? `Công tơ tổng trừ điện hai nhà: ${number.format(result.totalKwh)} − ${number.format(a)} − ${number.format(b)} = ${kwh(result.lossKwh)}.`
    : "Nhập số điện công tơ tổng để tính khoản chênh lệch.";
  $("meter-charge").hidden = !result.hasMeter || result.lossKwh === 0;
  $("meter-charge").textContent = `Tiền chênh lệch trước VAT là ${detailMoney(result.lossCost)}. Mỗi nhà chịu ${detailMoney(details.lossShare)}.`;
  renderRows(result, tiers);
}

function showResult() {
  $("result").focus({ preventScroll: true });
  $("result").scrollIntoView({ block: "start" });
}

$("tier-toggle").addEventListener("click", (event) => {
  const toggle = event.currentTarget;
  toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
  updateTierVisibility($("tier-rows").querySelectorAll(".tier-row").length);
});
$("calculator").addEventListener("submit", (event) => {
  event.preventDefault();
  if (update(true)) showResult();
});
$("calculator").addEventListener("input", (event) => update(false, event.target === vatInput));
$("example").addEventListener("click", () => {
  for (const house of ["A", "B"]) {
    $(`mode${house}`).value = "direct";
    $(`previous${house}`).value = $(`current${house}`).value = "";
  }
  $("usageA").value = "100";
  $("usageB").value = "150";
  $("meter").value = "260";
  if (update()) showResult();
});
$("clear").addEventListener("click", () => {
  if (!window.confirm("Xóa bản nháp đang lưu trên trình duyệt này?")) return;
  $("calculator").reset();
  vatInput.value = preferredVat;
  $("period").value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  update();
  try { localStorage.removeItem(storageKey); } catch { /* Storage is optional. */ }
});
$("print").addEventListener("click", () => {
  if (!viewedReport) update(true);
  if (!$("error").hidden || $("usageA").value === "" || $("usageB").value === "") return;
  window.print();
});
update();

$("logout").addEventListener("click", async () => {
  $("logout").disabled = true;
  try {
    await api("/api/auth/logout", {});
    window.location.replace("/login");
  } catch (error) {
    message(`Chưa đăng xuất được: ${error.message}`, true);
    $("logout").disabled = false;
  }
});

async function api(path, data) {
  const response = await fetch(path, {
    ...(data ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
    signal: AbortSignal.timeout(25000),
  });
  if (response.status === 401) {
    window.location.replace("/login");
    throw new Error("Phiên truy cập đã hết hạn. Vui lòng nhập mã lại.");
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Không thể kết nối máy chủ.");
  return payload;
}

window.addEventListener("pageshow", async (event) => {
  if (!event.persisted) return;
  try {
    const response = await fetch("/api/auth/status", { cache: "no-store" });
    const status = await response.json();
    if (!response.ok || !status.authenticated) window.location.replace("/login");
  } catch { window.location.replace("/login"); }
});

function message(text, isError = false) {
  $("cloud-message").textContent = text;
  $("cloud-message").classList.toggle("cloud-error", isError);
}

function setConnected(value) {
  connected = value;
  $("cloud-status").textContent = value ? "Đã xác nhận kết nối Google" : "Chưa kết nối Google";
}

function setCloudBusy(value) {
  cloudBusy = value;
  $("save-report").disabled = !connected || value;
  $("refresh-reports").disabled = value;
  document.querySelectorAll(".report-open").forEach((button) => button.disabled = value);
  document.querySelectorAll(".report-delete").forEach((button) => button.disabled = value || !connected || !canDeleteReports);
}

function acceptReports(incoming) {
  if (!Array.isArray(incoming) || incoming.some((report) =>
    !report?.revision || !report.inputs || !report.result || !report.tariff ||
    !Array.isArray(report.result.rows) || !Array.isArray(report.tariff.tiers) ||
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(report.period) ||
    !Number.isSafeInteger(report.result.total) ||
    report.result.aTotal + report.result.bTotal !== report.result.total)) {
    throw new Error("Dữ liệu báo cáo từ Google chưa hợp lệ. Không cập nhật lịch sử.");
  }
  reports = [...incoming].sort((a, b) => b.period.localeCompare(a.period));
  renderReports();
}

function openReport(report) {
  fields.forEach((key) => $(key).value = report.inputs[key] ?? (key.startsWith("mode") ? "direct" : ""));
  const vat = report.tariff.vat ?? resolveVatRate();
  vatInput.value = String(Number((vat * 100).toFixed(2)));
  update();
  setResultNames(report.inputs.nameA ?? HOUSEHOLD_A, report.inputs.nameB ?? HOUSEHOLD_B);
  displayResult(report.result, Number(report.inputs.usageA), Number(report.inputs.usageB), vat, report.tariff.tiers);
  if (report.tariff.households === 2) $("tariff-allowance").textContent = "Định mức 2 hộ (bản lưu)";
  viewedReport = report;
  $("saved-view").hidden = false;
  $("saved-view").textContent = `Đang xem bản đã lưu tháng ${formatPeriod(report.period)} · ${new Date(report.updatedAt).toLocaleString("vi-VN")}. Sửa ô nhập sẽ tạo bản nháp; bấm lưu và xác nhận để cập nhật.`;
  showResult();
  message(`Đã mở tháng ${formatPeriod(report.period)} theo số liệu đã chốt. Có thể dùng “In kết quả” để in báo cáo tháng này.`);
}

function formatPeriod(period) {
  const [year, month] = period.split("-");
  return `${month}/${year}`;
}

function renderReports() {
  $("report-empty").hidden = reports.length > 0;
  const cards = reports.map((report) => {
    const card = $("report-template").content.firstElementChild.cloneNode(true);
    const period = formatPeriod(report.period);
    card.querySelector(".report-period").textContent = `Tháng ${period}`;
    card.querySelector(".report-total strong").textContent = money(report.result.total);
    card.querySelector(".report-house-a").textContent = report.inputs.nameA ?? HOUSEHOLD_A;
    card.querySelector(".report-house-b").textContent = report.inputs.nameB ?? HOUSEHOLD_B;
    card.querySelector(".report-amount-a").textContent = money(report.result.aTotal);
    card.querySelector(".report-amount-b").textContent = money(report.result.bTotal);
    card.querySelector(".report-meter").textContent = report.result.hasMeter ? kwh(report.result.totalKwh) : "Chưa nhập";
    const openButton = card.querySelector(".report-open");
    openButton.disabled = cloudBusy;
    openButton.setAttribute("aria-label", `Mở báo cáo tháng ${period}`);
    openButton.addEventListener("click", () => openReport(report));
    const deleteButton = card.querySelector(".report-delete");
    deleteButton.disabled = cloudBusy || !canDeleteReports;
    deleteButton.setAttribute("aria-label", `Xóa báo cáo tháng ${period}`);
    if (!canDeleteReports) deleteButton.title = "Cần cập nhật bản triển khai Apps Script để bật chức năng xóa.";
    deleteButton.addEventListener("click", () => deleteReport(report));
    return card;
  });
  $("report-rows").replaceChildren(...cards);
}

async function refreshReports() {
  if (cloudBusy) return;
  setCloudBusy(true);
  try {
    const status = await api("/api/sheets/status");
    if (!status.configured) throw new Error("Máy chủ chưa có cấu hình Google Sheets. Báo người quản lý ứng dụng.");
    const data = await api("/api/reports");
    canDeleteReports = data.capabilities?.deleteReports === true;
    acceptReports(data.reports);
    setConnected(true);
    message(`Đã tải ${reports.length} báo cáo từ Google Sheets.`);
  } catch (error) {
    setConnected(false);
    message(`Chưa tải được báo cáo: ${error.message}`, true);
  } finally {
    setCloudBusy(false);
  }
}

$("refresh-reports").addEventListener("click", refreshReports);
$("save-report").addEventListener("click", async () => {
  if (cloudBusy) return;
  const wasViewing = viewedReport !== null;
  update(true);
  if (!$("error").hidden || !$("usageA").value || !$("usageB").value) return;
  const inputs = Object.fromEntries(fields.map((key) => [key, $(key).value]));
  inputs.vatPercent = vatInput.value;
  if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(inputs.period)) {
    message("Vui lòng chọn kỳ tháng trước khi lưu.", true);
    $("period").focus();
    return;
  }
  const existing = reports.find((report) => report.period === inputs.period);
  if (existing && !window.confirm(`Tháng ${formatPeriod(inputs.period)} đã có báo cáo. Ghi đè bằng số liệu đang nhập${wasViewing ? " và bảng giá hiện tại" : ""}?`)) return;
  setCloudBusy(true);
  message("Đang gửi báo cáo lên Google. Chưa xác nhận lưu thành công…");
  try {
    const { report } = await api("/api/reports", { inputs, expectedRevision: existing?.revision ?? null });
    acceptReports([...reports.filter((item) => item.period !== report.period), report]);
    message(`Đã lưu tháng ${formatPeriod(report.period)} lên Google Sheets, được Google xác nhận lúc ${new Date(report.updatedAt).toLocaleString("vi-VN")}.`);
  } catch (error) {
    message(`Chưa xác nhận được bản lưu: ${error.message} Hãy tải lại lịch sử trước khi thử lại.`, true);
  } finally { setCloudBusy(false); }
});

async function deleteReport(report) {
  if (cloudBusy || !connected || !canDeleteReports) return;
  const period = formatPeriod(report.period);
  if (!window.confirm(
    `Xóa báo cáo tháng ${period}?\n\n${report.inputs.nameA}: ${money(report.result.aTotal)}\n${report.inputs.nameB}: ${money(report.result.bTotal)}\nTổng: ${money(report.result.total)}\n\nBáo cáo sẽ bị xóa khỏi Google Sheets và lịch sử web. Không thể hoàn tác trên web. Bản nháp đang nhập vẫn được giữ.\n\nBạn chắc chắn muốn xóa?`
  )) return;
  setCloudBusy(true);
  message(`Đang xóa báo cáo tháng ${period} trên Google Sheets. Chưa xác nhận xóa thành công…`);
  try {
    const data = await api("/api/reports/delete", { period: report.period, expectedRevision: report.revision });
    if (data.deleted !== true || data.period !== report.period || data.revision !== report.revision) {
      throw new Error("Phản hồi chưa xác nhận đúng báo cáo cần xóa.");
    }
    acceptReports(reports.filter((item) => item.period !== report.period));
    if (viewedReport?.period === report.period) {
      update();
      $("saved-view").hidden = false;
      $("saved-view").textContent = `Báo cáo tháng ${period} đã bị xóa trên Google. Số liệu đang hiển thị chỉ là bản nháp chưa lưu.`;
    }
    message(`Đã xóa báo cáo tháng ${period} khỏi Google Sheets, được Google xác nhận. Bản nháp trên máy vẫn được giữ.`);
  } catch (error) {
    message(`Chưa xác nhận xóa thành công: ${error.message} Hãy tải lại lịch sử trước khi thử lại.`, true);
  } finally { setCloudBusy(false); }
}

await refreshReports();
