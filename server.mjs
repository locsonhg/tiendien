import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve, extname } from "node:path";
import { createAuth } from "./auth.mjs";
import { environmentSheetsConfig, runtimeSettings } from "./runtime.mjs";
import { buildReport, callSheet, validateEndpoint, validateDeleteRequest, SPREADSHEET_ID, SPREADSHEET_URL } from "./reports.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".mjs": "text/javascript; charset=utf-8" };
const configPath = resolve(root, ".local/sheets.json");
const staticFiles = new Set(["/index.html", "/styles.css", "/app.mjs", "/calculator.mjs", "/login.html", "/login.css", "/login.mjs"]);
const publicFiles = new Set(["/styles.css", "/login.css", "/login.mjs"]);

async function getConfig() {
  try { return JSON.parse(await readFile(configPath, "utf8")); } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Không đọc được cấu hình kết nối trên máy chủ.");
    await mkdir(resolve(root, ".local"), { recursive: true, mode: 0o700 });
    const config = { token: randomBytes(32).toString("hex"), endpoint: "" };
    try { await writeFile(configPath, JSON.stringify(config), { mode: 0o600, flag: "wx" }); } catch (writeError) {
      if (writeError.code === "EEXIST") return JSON.parse(await readFile(configPath, "utf8"));
      throw writeError;
    }
    return config;
  }
}

async function body(req) {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 12000) throw new Error("Dữ liệu gửi quá lớn.");
  }
  try { return JSON.parse(text); } catch { throw new Error("Dữ liệu JSON không hợp lệ."); }
}

function json(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

export function createAppServer({
  sheetCaller = callSheet,
  env = process.env,
  auth = createAuth({ pin: env.APP_PIN ?? "080990", secureCookies: env.NODE_ENV === "production" }),
} = {}) {
  const runtime = runtimeSettings(env);
  const environmentConfig = environmentSheetsConfig(env);
  const getSheetsConfig = () => environmentConfig || getConfig();
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
    try {
      const host = req.headers.host || "";
      const pathname = new URL(req.url, "http://localhost").pathname;
      if (pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
        json(res, 200, { ok: true });
        return;
      }
      const origin = runtime.originForHost(host);
      if (!origin) {
        json(res, 403, { error: "Host không được phép." });
        return;
      }
      if (pathname.startsWith("/api/")) {
        // Match the configured public HTTPS origin behind Render's reverse proxy.
        if (req.headers["sec-fetch-site"] === "cross-site" ||
            (req.headers.origin && req.headers.origin !== origin)) {
          json(res, 403, { error: "Chỉ chấp nhận yêu cầu từ web này." });
          return;
        }
        if (pathname === "/api/auth/status" && req.method === "GET") {
          json(res, 200, { authenticated: auth.authenticated(req) });
          return;
        }
        if (pathname === "/api/auth/login" && req.method === "POST") {
          const request = await body(req);
          const result = auth.login(request?.pin, req.socket.remoteAddress || "unknown", req);
          if (result.cookie) res.setHeader("Set-Cookie", result.cookie);
          if (result.retryAfter) res.setHeader("Retry-After", String(result.retryAfter));
          json(res, result.status, result.ok ? { authenticated: true } : { error: result.error });
          return;
        }
        if (pathname === "/api/auth/logout" && req.method === "POST") {
          res.setHeader("Set-Cookie", auth.logout(req));
          json(res, 200, { authenticated: false });
          return;
        }
        if (!auth.authenticated(req)) {
          json(res, 401, { error: "Bạn cần nhập mã truy cập để tiếp tục." });
          return;
        }
        const config = await getSheetsConfig();
        if (pathname === "/api/sheets/status" && req.method === "GET") {
          json(res, 200, { configured: Boolean(config.endpoint), managedByEnvironment: Boolean(environmentConfig), spreadsheetUrl: SPREADSHEET_URL });
        } else if (pathname === "/api/sheets/setup-script" && req.method === "GET") {
          if (runtime.production) {
            json(res, 403, { error: "Mã kết nối được giữ trong cấu hình hosting. Hãy cập nhật Apps Script từ máy quản lý, không tải secret từ web public." });
            return;
          }
          const template = await readFile(resolve(root, "google-apps-script/Code.gs"), "utf8");
          res.writeHead(200, {
            "Content-Type": "text/plain; charset=utf-8",
            "Content-Disposition": 'attachment; filename="ChiaDien-GoogleSheets.gs"',
          });
          res.end(template.replace("__SPREADSHEET_ID__", SPREADSHEET_ID).replace("__API_TOKEN__", config.token));
        } else if (pathname === "/api/sheets/connect" && req.method === "POST") {
          const endpoint = validateEndpoint((await body(req)).url);
          if (environmentConfig && endpoint !== config.endpoint) {
            throw new Error("Kết nối do hosting quản lý. Muốn đổi URL, cập nhật SHEETS_ENDPOINT trong cấu hình Render.");
          }
          const next = { ...config, endpoint };
          const data = await sheetCaller(next, "list");
          if (!Array.isArray(data.reports)) throw new Error("Phản hồi thiếu danh sách báo cáo.");
          if (!environmentConfig) await writeFile(configPath, JSON.stringify(next), { mode: 0o600 });
          json(res, 200, { connected: true, reports: data.reports, capabilities: data.capabilities });
        } else if (pathname === "/api/reports" && req.method === "GET") {
          const data = await sheetCaller(config, "list");
          if (!Array.isArray(data.reports)) throw new Error("Phản hồi thiếu danh sách báo cáo.");
          json(res, 200, data);
        } else if (pathname === "/api/reports/delete" && req.method === "POST") {
          const request = validateDeleteRequest(await body(req));
          const data = await sheetCaller(config, "delete", request);
          if (data.deleted !== true || data.period !== request.period || data.revision !== request.expectedRevision) {
            throw new Error("Google chưa xác nhận đúng báo cáo đã xóa. Tải lại lịch sử để kiểm tra trước khi thử lại.");
          }
          json(res, 200, data);
        } else if (pathname === "/api/reports" && req.method === "POST") {
          const request = await body(req);
          const report = buildReport(request.inputs);
          if (request.expectedRevision !== null &&
              (typeof request.expectedRevision !== "string" || request.expectedRevision.length > 100)) {
            throw new Error("Thiếu phiên bản để lưu an toàn. Tải lại lịch sử trước khi lưu.");
          }
          const data = await sheetCaller(config, "save", { report, expectedRevision: request.expectedRevision });
          if (data.report?.period !== report.period || !data.report?.revision) {
            throw new Error("Google chưa xác nhận đúng kỳ báo cáo. Tải lại lịch sử trước khi thử lại.");
          }
          json(res, 200, data);
        } else {
          json(res, 404, { error: "Không tìm thấy thao tác." });
        }
        return;
      }
      const target = pathname === "/" ? "/index.html" : pathname === "/login" ? "/login.html" : pathname;
      if (req.method !== "GET" || !staticFiles.has(target)) {
        res.writeHead(404).end("Not found");
        return;
      }
      const authenticated = auth.authenticated(req);
      if (target === "/login.html" && authenticated) {
        res.writeHead(303, { Location: "/" }).end();
        return;
      }
      if (target !== "/login.html" && !publicFiles.has(target) && !authenticated) {
        if (target === "/index.html") res.writeHead(303, { Location: "/login" }).end();
        else json(res, 401, { error: "Bạn cần nhập mã truy cập để tiếp tục." });
        return;
      }
      const data = await readFile(resolve(root, target.slice(1)));
      res.writeHead(200, { "Content-Type": types[extname(target)] });
      res.end(data);
    } catch (error) {
      json(res, error.code === "CONFLICT" ? 409 : 400, { error: error.message });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const runtime = runtimeSettings();
  createAppServer().listen(port, runtime.host, () => console.log(`Chia Dien listening on ${runtime.host}:${port}`));
}
