import test from "node:test";
import assert from "node:assert/strict";
import { createAuth } from "./auth.mjs";
import { createAppServer } from "./server.mjs";

const pin = "080990";
const request = (cookie = "") => ({ headers: { cookie } });
const sessionRequest = (result) => request(result.cookie.split(";")[0]);

test("PIN requires exactly six digits and preserves a leading zero", () => {
  const auth = createAuth({ pin });
  for (const value of ["80990", 80990, null, "08099a"]) {
    assert.equal(auth.login(value, "shape-" + String(value), request()).status, 400);
  }
  assert.equal(auth.login("123456", "wrong", request()).status, 401);
  const result = auth.login(pin, "correct", request());
  assert.equal(result.ok, true);
  assert.equal(auth.authenticated(sessionRequest(result)), true);
  assert.equal(auth.authenticated(request("chia_dien_session=fake")), false);
});

test("session expires after its TTL and logout invalidates the token immediately", () => {
  let time = 0;
  const auth = createAuth({ pin, now: () => time, sessionTtlMs: 1000 });
  const result = auth.login(pin, "one", request());
  const req = sessionRequest(result);
  time = 999;
  assert.equal(auth.authenticated(req), true);
  time = 1000;
  assert.equal(auth.authenticated(req), false);
  const next = auth.login(pin, "one", request());
  assert.match(auth.logout(sessionRequest(next)), /Max-Age=0/);
  assert.equal(auth.authenticated(sessionRequest(next)), false);
});

test("households can log in independently and session rotation invalidates only the old token", () => {
  const auth = createAuth({ pin });
  const first = auth.login(pin, "one", request());
  const second = auth.login(pin, "two", request());
  const rotated = auth.login(pin, "one", sessionRequest(first));
  assert.notEqual(rotated.cookie, first.cookie);
  assert.equal(auth.authenticated(sessionRequest(first)), false);
  assert.equal(auth.authenticated(sessionRequest(second)), true);
  auth.logout(sessionRequest(rotated));
  assert.equal(auth.authenticated(sessionRequest(rotated)), false);
  assert.equal(auth.authenticated(sessionRequest(second)), true);
});

test("five failed attempts throttle login and allow recovery after the cooldown", () => {
  let time = 0;
  const auth = createAuth({ pin, now: () => time });
  for (let index = 0; index < 4; index++) assert.equal(auth.login("999999", "client", request()).status, 401);
  const limited = auth.login("999999", "client", request());
  assert.equal(limited.status, 429);
  assert.equal(limited.retryAfter, 60);
  assert.equal(auth.login(pin, "client", request()).status, 429);
  time = 60000;
  assert.equal(auth.login(pin, "client", request()).ok, true);
});

test("cookies use HttpOnly, SameSite and explicit production Secure settings", () => {
  const local = createAuth({ pin, secureCookies: false }).login(pin, "one", request());
  assert.match(local.cookie, /HttpOnly/);
  assert.match(local.cookie, /SameSite=Strict/);
  assert.match(local.cookie, /Max-Age=43200/);
  assert.doesNotMatch(local.cookie, /Secure/);
  const production = createAuth({ pin, secureCookies: true }).login(pin, "two", request());
  assert.match(production.cookie, /; Secure/);
  for (const invalid of ["", "12345", "1234567", "abcdef", 80990]) {
    assert.throws(() => createAuth({ pin: invalid }));
  }
});

async function startServer(t, options = {}) {
  const server = createAppServer({ env: {}, auth: createAuth({ pin, secureCookies: false }), ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const login = (value, headers = {}) => fetch(origin + "/api/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ pin: value }),
  });
  return { origin, login };
}

test("unauthenticated users cannot read reports, mutate data or download setup tokens", async (t) => {
  let upstreamCalls = 0;
  const { origin } = await startServer(t, { sheetCaller: async () => { upstreamCalls++; return {}; } });
  const page = await fetch(origin + "/", { redirect: "manual" });
  assert.equal(page.status, 303);
  assert.equal(page.headers.get("location"), "/login");
  for (const [path, method] of [
    ["/api/reports", "GET"], ["/api/reports", "POST"], ["/api/reports/delete", "POST"],
    ["/api/sheets/status", "GET"], ["/api/sheets/connect", "POST"], ["/api/sheets/setup-script", "GET"],
    ["/app.mjs", "GET"], ["/calculator.mjs", "GET"],
  ]) assert.equal((await fetch(origin + path, { method })).status, 401);
  assert.equal(upstreamCalls, 0);
  assert.deepEqual(await (await fetch(origin + "/api/auth/status")).json(), { authenticated: false });
  for (const path of ["/login", "/login.html", "/login.mjs", "/login.css", "/styles.css"]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.ok(!(await response.text()).includes(pin));
  }
  assert.equal((await fetch(origin + "/auth.mjs")).status, 404);
});

test("HTTP login enables access, redirects away from login and logout revokes access", async (t) => {
  const { origin, login } = await startServer(t, { sheetCaller: async () => ({ reports: [] }) });
  assert.equal((await login("000000")).status, 401);
  const response = await login(pin);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { authenticated: true });
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const headers = { Cookie: cookie };
  const page = await fetch(origin + "/", { headers });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('id="logout"'));
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal((await fetch(origin + "/app.mjs", { headers })).status, 200);
  const loginPage = await fetch(origin + "/login", { headers, redirect: "manual" });
  assert.equal(loginPage.status, 303);
  assert.equal(loginPage.headers.get("location"), "/");
  assert.equal((await fetch(origin + "/api/reports", { headers })).status, 200);
  const logout = await fetch(origin + "/api/auth/logout", { method: "POST", headers });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await fetch(origin + "/api/reports", { headers })).status, 401);
});

test("cross-site login/logout are rejected and throttled responses include Retry-After", async (t) => {
  const { origin, login } = await startServer(t);
  assert.equal((await login(pin, { Origin: "https://evil.test" })).status, 403);
  assert.equal((await login(pin, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await fetch(origin + "/api/auth/logout", {
    method: "POST", headers: { Origin: "https://evil.test" },
  })).status, 403);
  for (let i = 0; i < 4; i++) assert.equal((await login("000000")).status, 401);
  const blocked = await login("000000");
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal(blocked.headers.get("set-cookie"), null);
});
