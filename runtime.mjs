import { validateEndpoint } from "./reports.mjs";

export function environmentSheetsConfig(env = process.env) {
  const endpoint = env.SHEETS_ENDPOINT;
  const token = env.SHEETS_TOKEN;
  if (!endpoint && !token) {
    if (env.NODE_ENV === "production") {
      throw new Error("Production cần SHEETS_ENDPOINT và SHEETS_TOKEN để giữ kết nối Google sau khi khởi động lại.");
    }
    return null;
  }
  validateEndpoint(endpoint);
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{32,256}$/.test(token)) {
    throw new Error("SHEETS_TOKEN thiếu hoặc không hợp lệ. Dùng đúng mã đã cấu hình trong Apps Script.");
  }
  return { endpoint, token };
}

export function runtimeSettings(env = process.env) {
  const production = env.NODE_ENV === "production";
  if (production && !/^\d{6}$/.test(env.APP_PIN || "")) {
    throw new Error("Production cần APP_PIN gồm đúng 6 chữ số.");
  }
  const origins = new Map();
  const addOrigin = (value) => {
    let url;
    try { url = new URL(value); } catch { throw new Error("APP_ORIGIN hoặc URL Render không hợp lệ."); }
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("Địa chỉ public phải là HTTPS origin, không chứa đường dẫn, tài khoản hoặc query.");
    }
    origins.set(url.host.toLowerCase(), url.origin);
  };
  if (env.APP_ORIGIN) addOrigin(env.APP_ORIGIN);
  if (env.RENDER_EXTERNAL_URL) addOrigin(env.RENDER_EXTERNAL_URL);
  if (env.RENDER_EXTERNAL_HOSTNAME) addOrigin(`https://${env.RENDER_EXTERNAL_HOSTNAME}`);
  if (production && !origins.size) throw new Error("Production cần APP_ORIGIN hoặc địa chỉ Render tự cấp.");
  return {
    production,
    host: env.HOST || (production ? "0.0.0.0" : "127.0.0.1"),
    originForHost(host) {
      if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return `http://${host}`;
      return origins.get(host.toLowerCase()) || null;
    },
  };
}
