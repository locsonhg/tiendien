import test from "node:test";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { runtimeSettings, environmentSheetsConfig } from "./runtime.mjs";
import { createAppServer } from "./server.mjs";

const endpoint = "https://script.google.com/macros/s/DEPLOYMENT_TEST/exec";
const env = {
  NODE_ENV: "production", APP_PIN: "080990",
  RENDER_EXTERNAL_HOSTNAME: "chia-dien-test.onrender.com",
  RENDER_EXTERNAL_URL: "https://chia-dien-test.onrender.com",
  SHEETS_ENDPOINT: endpoint, SHEETS_TOKEN: "test-token-".repeat(8),
};

// Native fetch normalizes Host; use HTTP directly to test Render's external Host.
function fetchWithHost(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: options.method || "GET", headers: options.headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const headers = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
        }
        resolve(new Response(options.method === "HEAD" ? null : Buffer.concat(chunks), {
          status: res.statusCode, headers,
        }));
      });
    });
    req.on("error", reject);
    req.end(options.body);
  });
}

test("runtime binds production on all interfaces and only trusts configured hosts", () => {
  const local = runtimeSettings({});
  assert.equal(local.host, "127.0.0.1");
  assert.equal(local.originForHost("localhost:3000"), "http://localhost:3000");
  assert.equal(local.originForHost("evil.test"), null);
  const production = runtimeSettings(env);
  assert.equal(production.host, "0.0.0.0");
  assert.equal(production.originForHost(env.RENDER_EXTERNAL_HOSTNAME), env.RENDER_EXTERNAL_URL);
  assert.equal(production.originForHost("chia-dien-test.onrender.com.evil.test"), null);
  assert.throws(() => runtimeSettings({ NODE_ENV: "production" }));
  assert.throws(() => runtimeSettings({ NODE_ENV: "production", APP_PIN: "123456" }));
  for (const APP_ORIGIN of ["http://public.test", "https://public.test/path", "https://u:p@public.test", "https://public.test/?q=x"]) {
    assert.throws(() => runtimeSettings({ ...env, APP_ORIGIN }));
  }
});

test("Google environment configuration is complete, validated and never silently replaced", () => {
  assert.equal(environmentSheetsConfig({}), null);
  assert.deepEqual(environmentSheetsConfig(env), { endpoint, token: env.SHEETS_TOKEN });
  assert.throws(() => environmentSheetsConfig({ NODE_ENV: "production" }));
  assert.throws(() => environmentSheetsConfig({ SHEETS_ENDPOINT: endpoint }));
  assert.throws(() => environmentSheetsConfig({ SHEETS_TOKEN: env.SHEETS_TOKEN }));
  assert.throws(() => environmentSheetsConfig({ SHEETS_ENDPOINT: endpoint, SHEETS_TOKEN: "short" }));
  assert.throws(() => createAppServer({ env: { ...env, SHEETS_TOKEN: "" } }));
});

async function start(t, calls) {
  const server = createAppServer({
    env,
    sheetCaller: async (config, action) => {
      calls.push({ config, action });
      return { reports: [], capabilities: { deleteReports: true } };
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("Render health checks are public and independent of Google/authentication", async (t) => {
  const calls = [];
  const origin = await start(t, calls);
  const health = await fetchWithHost(origin + "/healthz", { headers: { Host: "10.0.0.1:10000" } });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal((await fetch(origin + "/healthz", { method: "HEAD" })).status, 200);
  assert.equal(calls.length, 0);
  assert.equal((await fetchWithHost(origin + "/", { headers: { Host: "evil.test" } })).status, 403);
});

test("HTTPS Render origin supports login while secrets stay in environment, not downloadable", async (t) => {
  const calls = [];
  const origin = await start(t, calls);
  const baseHeaders = { Host: env.RENDER_EXTERNAL_HOSTNAME, Origin: env.RENDER_EXTERNAL_URL };
  const login = await fetchWithHost(origin + "/api/auth/login", {
    method: "POST", headers: { ...baseHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ pin: env.APP_PIN }),
  });
  assert.equal(login.status, 200);
  assert.match(login.headers.get("set-cookie"), /; Secure/);
  const headers = { ...baseHeaders, Cookie: login.headers.get("set-cookie").split(";")[0] };
  const status = await (await fetchWithHost(origin + "/api/sheets/status", { headers })).json();
  assert.equal(status.configured, true);
  assert.equal(status.managedByEnvironment, true);
  assert.ok(!JSON.stringify(status).includes(env.SHEETS_TOKEN));
  assert.equal((await fetchWithHost(origin + "/api/sheets/setup-script", { headers })).status, 404);
  assert.equal((await fetchWithHost(origin + "/api/reports", { headers })).status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].config.token, env.SHEETS_TOKEN);
  assert.equal((await fetchWithHost(origin + "/api/reports", { headers: { ...headers, Origin: "https://evil.test" } })).status, 403);
  const change = await fetchWithHost(origin + "/api/sheets/connect", {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ url: endpoint.replace("DEPLOYMENT_TEST", "OTHER") }),
  });
  assert.equal(change.status, 404);
  assert.equal(calls.length, 1);
});

test("the same hosted Google connection survives new server instances without a local file", async (t) => {
  for (let index = 0; index < 2; index++) {
    const calls = [];
    const origin = await start(t, calls);
    const login = await fetch(origin + "/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: env.APP_PIN }),
    });
    const headers = { Cookie: login.headers.get("set-cookie").split(";")[0] };
    assert.equal((await fetch(origin + "/api/reports", { headers })).status, 200);
    assert.deepEqual(calls[0].config, { endpoint, token: env.SHEETS_TOKEN });
  }
});
