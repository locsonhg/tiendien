import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { buildReport, callSheet, validateEndpoint, validateDeleteRequest, SPREADSHEET_URL } from "./reports.mjs";
import { createAppServer } from "./server.mjs";

const inputs = { period: "2026-10", usageA: "100", usageB: "150", meter: "260", nameA: "Nhà A", nameB: "Nhà B", note: "" };
const endpoint = "https://script.google.com/macros/s/TEST_DEPLOYMENT/exec";

async function loginCookie(origin) {
  const response = await fetch(origin + "/api/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: process.env.APP_PIN ?? "080990" }),
  });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie").split(";")[0];
}

test("reports store complete independent inputs, VAT and tariff snapshots", () => {
  const report = buildReport(inputs);
  assert.equal(report.result.total, 640051);
  assert.equal(report.tariff.households, 1);
  assert.equal(report.tariff.vat, .08);
  assert.deepEqual(report.tariff.tiers, [
    { capacity: 100, price: 1901 },
    { capacity: 100, price: 2289 },
    { capacity: 200, price: 2894 },
    { capacity: 300, price: 3456 },
    { capacity: null, price: 3844 },
  ]);
  assert.equal(report.inputs.period, report.period);
  assert.notEqual(report.inputs, inputs);
  assert.equal(report.inputs.nameA, "Nhà Lan Sơn");
  assert.equal(report.inputs.nameB, "Nhà Giang Tuyết");
  assert.equal(buildReport({ ...inputs, meter: "" }).result.hasMeter, false);
  assert.equal(buildReport({ ...inputs, usageA: "0", usageB: "0", meter: "" }).result.total, 0);
  const customVatReport = buildReport({ ...inputs, vatPercent: "10" });
  assert.equal(customVatReport.tariff.vat, .1);
  assert.equal(customVatReport.result.total, 651904);
  for (const vatPercent of ["", "-1", "101", "8.001", "0x10", null]) {
    assert.throws(() => buildReport({ ...inputs, vatPercent }), /VAT/);
  }
});

test("reports reject blank readings, bad periods and inconsistent meters", () => {
  for (const change of [{ period: "" }, { period: "2026-13" }, { period: "2026-1" },
    { usageA: "" }, { usageA: " " }, { usageA: true }, { usageA: "0x10" }, { meter: "1" },
      { usageB: "-1" }, { note: "a".repeat(121) }, { note: {} }]) {
    assert.throws(() => buildReport({ ...inputs, ...change }));
  }
});

test("server recomputes usage from readings instead of trusting a submitted total", () => {
  const report = buildReport({
    ...inputs, modeA: "readings", previousA: "1150", currentA: "1195", usageA: "999",
    modeB: "readings", previousB: "2080", currentB: "2145", usageB: "999", meter: "121",
  });
  assert.equal(report.inputs.usageA, "45");
  assert.equal(report.inputs.usageB, "65");
  assert.equal(report.inputs.previousA, "1150");
  assert.equal(report.inputs.currentB, "2145");
  assert.equal(report.inputs.modeA, "readings");
  assert.equal(report.result.total, 257223);
});

test("each household can choose its own input mode; old reports remain direct entry", () => {
  const report = buildReport({
    ...inputs, modeA: "readings", previousA: "100.10", currentA: "200.10",
    previousB: "500", currentB: "1",
  });
  assert.equal(report.inputs.usageA, "100");
  assert.equal(report.inputs.modeB, "direct");
  assert.equal(report.inputs.previousB, "");
  assert.equal(report.inputs.currentB, "");
  assert.equal(report.result.total, 640051);
  const legacy = buildReport(inputs);
  assert.equal(legacy.inputs.modeA, "direct");
  assert.equal(legacy.inputs.previousA, "");
  for (const change of [
    { modeA: "readings", previousA: "", currentA: "100" },
    { modeA: "readings", previousA: "101", currentA: "100" },
    { modeA: "unsupported" },
  ]) assert.throws(() => buildReport({ ...inputs, ...change }));
});

test("upstream endpoint is restricted to actual Google Apps Script exec URLs", () => {
  assert.equal(validateEndpoint(endpoint), endpoint);
  for (const url of ["http://127.0.0.1:3000", "https://evil.test", `${endpoint}?key=a`,
    "https://script.google.com.evil.test/macros/s/a/exec", endpoint.replace("/exec", "/dev")]) {
    assert.throws(() => validateEndpoint(url));
  }
});

test("gateway requires Google acknowledgement, surfaces conflicts and uncertain writes", async () => {
  const config = { endpoint, token: "not-logged-test-token" };
  let request;
  const data = await callSheet(config, "list", {}, async (url, options) => {
    request = JSON.parse(options.body);
    return { ok: true, json: async () => ({ ok: true, data: { reports: [] } }) };
  });
  assert.deepEqual(data.reports, []);
  assert.equal(request.token, config.token);
  assert.equal(request.action, "list");
  await assert.rejects(() => callSheet({}, "save"), /Chưa kết nối/);
  await assert.rejects(() => callSheet(config, "save", {}, async () => { throw new Error("timeout"); }), /tải lại lịch sử/);
  await assert.rejects(() => callSheet(config, "save", {}, async () => ({
    ok: true, json: async () => ({ ok: false, code: "CONFLICT", error: "stale" }),
  })), (error) => error.code === "CONFLICT");
  await assert.rejects(() => callSheet(config, "save", {}, async () => ({
    ok: true, json: async () => ({ ok: true }),
  })), /không hợp lệ/);
});

async function mockScript() {
  const rows = [];
  const properties = new Map();
  const sheet = {
    getLastRow: () => rows.length,
    getRange(row, column, count = 1, width = 1) {
      const range = {
        getValues: () => Array.from({ length: count }, (_, r) =>
          Array.from({ length: width }, (_, c) => rows[row - 1 + r]?.[column - 1 + c] ?? "")),
        setValues(values) {
          values.forEach((valuesRow, r) => valuesRow.forEach((value, c) => {
            rows[row - 1 + r] ??= [];
            rows[row - 1 + r][column - 1 + c] = value;
          }));
          return range;
        },
        getValue: () => rows[row - 1]?.[column - 1] ?? "",
      };
      for (const method of ["setNumberFormat", "setBackground", "setFontColor", "setFontWeight", "setWrap"]) {
        range[method] = () => range;
      }
      return range;
    },
    setFrozenRows() {}, setRowHeight() {}, setColumnWidths() {},
    deleteRow: (row) => rows.splice(row - 1, 1),
  };
  let created = false;
  const context = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (key) => properties.get(key),
      setProperties: (data) => Object.entries(data).forEach(([key, value]) => properties.set(key, value)),
    }) },
    SpreadsheetApp: {
      openById: () => ({
        getSheetByName: () => created ? sheet : null,
        insertSheet: () => { created = true; return sheet; },
      }),
      flush() {},
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, hasLock: () => true, releaseLock() {} }) },
    Utilities: { getUuid: () => crypto.randomUUID() },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (text) => ({ setMimeType: () => text }),
    },
  });
  vm.runInContext(await readFile(new URL("./google-apps-script/Code.gs", import.meta.url), "utf8"), context);
  context.setup();
  properties.set("API_TOKEN", "x".repeat(64));
  return {
    rows,
    request: (request) => JSON.parse(context.doPost({ postData: { contents: JSON.stringify({ token: "x".repeat(64), ...request }) } })),
  };
}

test("Apps Script authenticates, stores a month, reads it back and rejects stale overwrites", async () => {
  const mock = await mockScript();
  assert.equal(mock.request({ token: "wrong", action: "list" }).code, "AUTH");
  const report = buildReport({ ...inputs, vatPercent: "10" });
  const saved = mock.request({ action: "save", report, expectedRevision: null });
  assert.equal(saved.ok, true);
  assert.equal(mock.rows.length, 2);
  const [restored] = mock.request({ action: "list" }).data.reports;
  assert.equal(restored.result.total, 651904);
  assert.equal(restored.tariff.vat, .1);
  assert.equal(mock.rows[1][10], .1);
  assert.equal(mock.request({ action: "save", report, expectedRevision: null }).code, "CONFLICT");
  const updated = mock.request({
    action: "save", report: buildReport({ ...inputs, note: "=IMPORTXML(\"bad\")" }),
    expectedRevision: saved.data.report.revision,
  });
  assert.equal(updated.ok, true);
  assert.equal(mock.rows.length, 2);
  assert.ok(mock.rows[1][17].startsWith("'="));
  assert.notEqual(updated.data.report.revision, saved.data.report.revision);
  mock.rows[1][21] = "broken json";
  assert.equal(mock.request({ action: "list" }).ok, false);
});

test("Apps Script reads saved six-tier reports alongside new five-tier reports", async () => {
  const mock = await mockScript();
  const oldReport = buildReport(inputs);
  oldReport.tariff.households = 2;
  oldReport.tariff.tiers = [
    { capacity: 100, price: 1984 }, { capacity: 100, price: 2050 },
    { capacity: 200, price: 2380 }, { capacity: 200, price: 2998 },
    { capacity: 200, price: 3350 }, { capacity: null, price: 3460 },
  ];
  const allocations = [[50, 50, 0], [50, 50, 0], [0, 50, 10], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  oldReport.result = {
    ...oldReport.result,
    rows: oldReport.tariff.tiers.map(({ capacity, price }, index) => {
      const [a, b, loss] = allocations[index];
      return { tier: index + 1, capacity, price, a, b, loss };
    }),
    costs: [201700, 320700], subtotal: 546200, lossCost: 23800,
    tax: 43696, total: 589896, aTotal: 230688, bTotal: 359208,
  };
  const saved = mock.request({ action: "save", report: oldReport, expectedRevision: null });
  assert.equal(saved.ok, true);

  const newReport = buildReport({ ...inputs, period: "2026-11" });
  const mismatched = structuredClone(newReport);
  mismatched.result.rows.push(oldReport.result.rows[5]);
  assert.equal(mock.request({ action: "save", report: mismatched, expectedRevision: null }).ok, false);
  assert.equal(mock.request({ action: "save", report: newReport, expectedRevision: null }).ok, true);

  const { reports } = mock.request({ action: "list" }).data;
  assert.equal(reports.length, 2);
  assert.deepEqual(reports.find(({ period }) => period === oldReport.period), saved.data.report);
  assert.equal(reports.find(({ period }) => period === newReport.period).result.rows.length, 5);
});

test("Apps Script distinguishes missing total meter from zero loss", async () => {
  const mock = await mockScript();
  const saved = mock.request({ action: "save", report: buildReport({ ...inputs, meter: "" }), expectedRevision: null });
  assert.equal(saved.ok, true);
  for (const index of [5, 6, 9]) assert.equal(mock.rows[1][index], "");
});

test("current Apps Script stores and restores meter inputs without a schema change", async () => {
  const mock = await mockScript();
  const report = buildReport({
    ...inputs, modeA: "readings", previousA: "1150", currentA: "1250",
    modeB: "readings", previousB: "2080", currentB: "2230",
  });
  assert.equal(mock.request({ action: "save", report, expectedRevision: null }).ok, true);
  const restored = mock.request({ action: "list" }).data.reports[0];
  assert.deepEqual(restored.inputs, report.inputs);
  assert.equal(restored.result.total, 640051);
});
test("delete requests require an exact month and nonempty revision", () => {
  assert.deepEqual(validateDeleteRequest({ period: "2026-10", expectedRevision: "rev1" }), { period: "2026-10", expectedRevision: "rev1" });
  for (const request of [
    null, {}, { period: "2026-13", expectedRevision: "rev1" },
    { period: "2026-10", expectedRevision: null },
    { period: "2026-10", expectedRevision: "" },
    { period: "2026-10", expectedRevision: " " },
    { period: "2026-10", expectedRevision: "x".repeat(101) },
  ]) assert.throws(() => validateDeleteRequest(request));
});

test("Apps Script deletion removes only the selected row, preserving other months and the header", async () => {
  const mock = await mockScript();
  const first = mock.request({ action: "save", report: buildReport(inputs), expectedRevision: null }).data.report;
  const second = mock.request({ action: "save", report: buildReport({ ...inputs, period: "2026-11" }), expectedRevision: null }).data.report;
  assert.equal(mock.request({ action: "list" }).data.capabilities.deleteReports, true);
  const deleted = mock.request({ action: "delete", period: first.period, expectedRevision: first.revision });
  assert.deepEqual(deleted.data, { deleted: true, period: first.period, revision: first.revision });
  assert.equal(mock.rows.length, 2);
  assert.equal(mock.rows[0][0], "Kỳ tháng");
  assert.equal(mock.rows[1][0], second.period);
  assert.equal(mock.request({ action: "list" }).data.reports.length, 1);
  assert.equal(mock.request({ action: "delete", period: first.period, expectedRevision: first.revision }).code, "CONFLICT");
  assert.equal(mock.rows.length, 2);
});

test("delete rejects stale revisions, unauthenticated requests and missing fields", async () => {
  const mock = await mockScript();
  const first = mock.request({ action: "save", report: buildReport(inputs), expectedRevision: null }).data.report;
  for (const request of [
    { token: "wrong", action: "delete", period: first.period, expectedRevision: first.revision },
    { action: "delete", period: first.period, expectedRevision: "stale" },
    { action: "delete", period: first.period },
  ]) {
    assert.equal(mock.request(request).ok, false);
    assert.equal(mock.rows.length, 2);
  }
  const updated = mock.request({ action: "save", report: buildReport(inputs), expectedRevision: first.revision }).data.report;
  assert.equal(mock.request({ action: "delete", period: first.period, expectedRevision: first.revision }).code, "CONFLICT");
  assert.equal(mock.rows.length, 2);
  assert.equal(mock.request({ action: "delete", period: first.period, expectedRevision: updated.revision }).ok, true);
  assert.equal(mock.rows.length, 1);
  // Deleting the final data row must leave the tab reusable.
  assert.equal(mock.request({ action: "list" }).data.reports.length, 0);
  assert.equal(mock.request({ action: "save", report: buildReport(inputs), expectedRevision: null }).ok, true);
});

test("server deletion requires precise upstream confirmation and forwards conflicts", async (t) => {
  const calls = [];
  const server = createAppServer({
    env: {},
    sheetCaller: async (config, action, request) => {
      calls.push({ action, ...request });
      if (request.expectedRevision === "stale") {
        const error = new Error("stale report");
        error.code = "CONFLICT";
        throw error;
      }
      if (request.expectedRevision === "unconfirmed") return { deleted: true, period: "wrong-month", revision: request.expectedRevision };
      return { deleted: true, period: request.period, revision: request.expectedRevision };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const cookie = await loginCookie(origin);
  const remove = (data, headers = {}) => fetch(origin + "/api/reports/delete", {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, ...headers }, body: JSON.stringify(data),
  });
  assert.equal((await remove({ period: "2026-10", expectedRevision: null })).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await remove({ period: "2026-10", expectedRevision: "rev1" }, { Origin: "https://evil.test" })).status, 403);
  assert.equal(calls.length, 0);
  const response = await remove({ period: "2026-10", expectedRevision: "rev1" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).deleted, true);
  assert.deepEqual(calls[0], { action: "delete", period: "2026-10", expectedRevision: "rev1" });
  assert.equal((await remove({ period: "2026-10", expectedRevision: "stale" })).status, 409);
  assert.equal((await remove({ period: "2026-10", expectedRevision: "unconfirmed" })).status, 400);
});

test("local server keeps Sheet settings private and fixed across browser sessions", async (t) => {
  const server = createAppServer({ env: {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const cookie = await loginCookie(origin);
  for (const path of ["/.local/sheets.json", "/reports.mjs", "/server.mjs", "/google-apps-script/Code.gs", "/.artifacts/monthly-reports/build.mjs"]) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  assert.equal((await fetch(origin + "/")).status, 200);
  assert.equal((await fetch(origin + "/api/sheets/status", { headers: { Origin: "https://evil.test" } })).status, 403);
  const status = await (await fetch(origin + "/api/sheets/status", { headers: { Cookie: cookie } })).json();
  assert.equal(typeof status.configured, "boolean");
  assert.equal("token" in status, false);
  assert.equal(status.spreadsheetUrl, SPREADSHEET_URL);
  assert.equal((await fetch(origin + "/api/sheets/setup-script", { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(origin + "/households.mjs")).status, 401);
  assert.equal((await fetch(origin + "/households.mjs", { headers: { Cookie: cookie } })).status, 200);
  const html = await (await fetch(origin + "/", { headers: { Cookie: cookie } })).text();
  assert.ok(html.includes(`href="${SPREADSHEET_URL}"`));
  const response = await fetch(origin + "/api/sheets/connect", {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ url: "http://localhost:3000" }),
  });
  assert.equal(response.status, 404);
});
