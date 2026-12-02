// Install only in your own spreadsheet. Run setup once, then deploy.
const REPORT_TAB = "BaoCaoWeb";
const HEADERS = [
  "Kỳ tháng", "Tên nhà A", "Điện A (kWh)", "Tên nhà B", "Điện B (kWh)",
  "Điện tổng (kWh)", "Chênh lệch (kWh)", "Điện riêng A (đ)", "Điện riêng B (đ)",
  "Tiền chênh lệch (đ)", "VAT", "Trước VAT (đ)", "Thuế VAT (đ)", "Tổng đã VAT (đ)",
  "A phải trả (đ)", "B phải trả (đ)", "Định mức (hộ)", "Ghi chú",
  "Bảng giá tại kỳ", "Cập nhật lúc", "Phiên bản", "Dữ liệu báo cáo (JSON)"
];

function setup() {
  PropertiesService.getScriptProperties().setProperties({
    SPREADSHEET_ID: "__SPREADSHEET_ID__",
    API_TOKEN: "__API_TOKEN__"
  });
  const sheet = getReportSheet_();
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, HEADERS.length)
    .setBackground("#224f3b").setFontColor("#ffffff").setFontWeight("bold").setWrap(true);
  sheet.setRowHeight(1, 45);
  sheet.setColumnWidths(1, HEADERS.length, 155);
}

function getReportSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  if (!id) throw new Error("Chưa chạy hàm setup.");
  const book = SpreadsheetApp.openById(id);
  let sheet = book.getSheetByName(REPORT_TAB);
  if (!sheet) {
    sheet = book.insertSheet(REPORT_TAB);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }
  const headers = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  if (JSON.stringify(headers) !== JSON.stringify(HEADERS)) {
    throw new Error("Cấu trúc BaoCaoWeb đã thay đổi. Không tự ghi đè dữ liệu; hãy kiểm tra hàng tiêu đề.");
  }
  return sheet;
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function validateReport_(r) {
  if (!r || r.version !== 1 || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(r.period) ||
      !r.inputs || r.inputs.period !== r.period || !r.tariff || !r.result ||
      !Array.isArray(r.tariff.tiers) || ![5, 6].includes(r.tariff.tiers.length) ||
      !Array.isArray(r.result.rows) || r.result.rows.length !== r.tariff.tiers.length) {
    throw new Error("Dữ liệu báo cáo không hợp lệ.");
  }
  ["total", "aTotal", "bTotal"].forEach(function (key) {
    if (!Number.isSafeInteger(r.result[key]) || r.result[key] < 0) throw new Error("Tiền báo cáo không hợp lệ.");
  });
  if (r.result.aTotal + r.result.bTotal !== r.result.total) throw new Error("Tổng tiền hai nhà không khớp.");
}

function readReports_(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count <= 0) return [];
  if (count > 1200) throw new Error("Vượt giới hạn 1.200 kỳ; cần mở rộng trước khi tiếp tục.");
  const rows = sheet.getRange(2, 1, count, HEADERS.length).getValues();
  const seen = {};
  return rows.map(function (row, index) {
    let report;
    try { report = JSON.parse(row[21]); } catch (error) {
      throw new Error("Báo cáo ở dòng " + (index + 2) + " bị thiếu/hỏng JSON. Không bỏ qua để tránh mất dữ liệu.");
    }
    validateReport_(report);
    if (seen[report.period]) throw new Error("Trùng kỳ báo cáo " + report.period + " trong Sheet.");
    seen[report.period] = true;
    if (row[0] !== report.period || row[20] !== report.revision ||
        !report.revision || typeof report.updatedAt !== "string") {
      throw new Error("Kỳ hoặc phiên bản ở dòng " + (index + 2) + " không khớp bản lưu.");
    }
    return report;
  });
}

// Never interpret household names or notes as spreadsheet formulas.
function text_(value) {
  const text = String(value || "");
  return /^[\s]*[=+\-@]/.test(text) ? "'" + text : text;
}

function doPost(event) {
  let lock;
  try {
    if (!event || !event.postData || event.postData.contents.length > 40000) throw new Error("Yêu cầu không hợp lệ.");
    const request = JSON.parse(event.postData.contents);
    const token = PropertiesService.getScriptProperties().getProperty("API_TOKEN");
    if (!token || token.length < 32 || request.token !== token) {
      return json_({ ok: false, error: "Mã kết nối không đúng.", code: "AUTH" });
    }
    if (["list", "save", "delete"].indexOf(request.action) < 0) throw new Error("Thao tác không được hỗ trợ.");
    lock = LockService.getScriptLock();
    lock.waitLock(15000);
    const sheet = getReportSheet_();
    const reports = readReports_(sheet);
    if (request.action === "list") {
      return json_({ ok: true, data: { reports: reports, capabilities: { deleteReports: true } } });
    }
    if (request.action === "delete") {
      if (typeof request.period !== "string" ||
          !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(request.period) ||
          typeof request.expectedRevision !== "string" ||
          !request.expectedRevision.trim() || request.expectedRevision.length > 100) {
        throw new Error("Thiếu kỳ hoặc phiên bản để xóa an toàn.");
      }
      const deleteIndex = reports.findIndex(function (r) { return r.period === request.period; });
      if (deleteIndex < 0) {
        return json_({ ok: false, code: "CONFLICT", error: "Báo cáo không còn tồn tại. Tải lại lịch sử để kiểm tra." });
      }
      if (reports[deleteIndex].revision !== request.expectedRevision) {
        return json_({ ok: false, code: "CONFLICT", error: "Báo cáo đã được sửa ở nơi khác. Tải lại lịch sử và kiểm tra trước khi xóa." });
      }
      sheet.deleteRow(deleteIndex + 2);
      SpreadsheetApp.flush();
      if (readReports_(sheet).some(function (r) { return r.period === request.period; })) {
        throw new Error("Chưa xác minh được báo cáo đã xóa. Tải lại lịch sử để kiểm tra.");
      }
      return json_({ ok: true, data: { deleted: true, period: request.period, revision: request.expectedRevision } });
    }
    const incoming = request.report;
    validateReport_(incoming);
    const index = reports.findIndex(function (r) { return r.period === incoming.period; });
    const existing = index < 0 ? null : reports[index];
    if ((existing ? existing.revision : null) !== request.expectedRevision) {
      return json_({ ok: false, code: "CONFLICT", error: "Tháng này đã được lưu hoặc sửa ở nơi khác. Tải lại lịch sử rồi kiểm tra trước khi ghi đè." });
    }
    if (index < 0 && reports.length >= 1200) throw new Error("Đã đủ 1.200 kỳ báo cáo.");
    incoming.revision = Utilities.getUuid();
    incoming.updatedAt = new Date().toISOString();
    const i = incoming.inputs;
    const r = incoming.result;
    const serialized = JSON.stringify(incoming);
    const row = [
      incoming.period, text_(i.nameA), Number(i.usageA), text_(i.nameB), Number(i.usageB),
      r.hasMeter ? Number(i.meter) : "", r.hasMeter ? r.lossKwh : "",
      r.costs[0], r.costs[1], r.hasMeter ? r.lossCost : "", incoming.tariff.vat,
      r.subtotal, r.tax, r.total, r.aTotal, r.bTotal, incoming.tariff.households,
      text_(i.note), JSON.stringify(incoming.tariff), incoming.updatedAt, incoming.revision, serialized
    ];
    const rowNumber = index < 0 ? sheet.getLastRow() + 1 : index + 2;
    sheet.getRange(rowNumber, 1).setNumberFormat("@");
    sheet.getRange(rowNumber, 1, 1, HEADERS.length).setValues([row]);
    sheet.getRange(rowNumber, 11).setNumberFormat("0%");
    SpreadsheetApp.flush();
    if (sheet.getRange(rowNumber, 22).getValue() !== serialized) throw new Error("Chưa xác minh được bản ghi sau khi lưu.");
    return json_({ ok: true, data: { report: incoming } });
  } catch (error) {
    return json_({ ok: false, error: error.message || "Không thể xử lý báo cáo." });
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

function doGet() {
  return json_({ ok: false, error: "API yêu cầu POST có mã kết nối. Không có dữ liệu công khai." });
}
