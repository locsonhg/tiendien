import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "chia_dien_session";

export function createAuth({
  pin = process.env.APP_PIN ?? "080990",
  now = Date.now,
  sessionTtlMs = 12 * 60 * 60 * 1000,
  maxAttempts = 5,
  blockMs = 60 * 1000,
  secureCookies = process.env.NODE_ENV === "production",
} = {}) {
  if (typeof pin !== "string" || !/^\d{6}$/.test(pin)) {
    throw new Error("APP_PIN phải có đúng 6 chữ số.");
  }
  const pinHash = createHash("sha256").update(pin).digest();
  const sessions = new Map();
  const attempts = new Map();
  const tokenHash = (token) => createHash("sha256").update(token).digest("hex");
  const cookie = (token, maxAge) =>
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookies ? "; Secure" : ""}`;
  const prune = () => {
    const time = now();
    for (const [key, expires] of sessions) if (expires <= time) sessions.delete(key);
    for (const [key, state] of attempts) if (state.resetAt <= time) attempts.delete(key);
  };
  const getToken = (req) => {
    const value = (req.headers.cookie || "").split(";")
      .map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`));
    return value?.slice(COOKIE_NAME.length + 1) || "";
  };
  return {
    authenticated(req) {
      prune();
      const token = getToken(req);
      return /^[a-f0-9]{64}$/.test(token) && sessions.has(tokenHash(token));
    },
    login(candidate, client, req) {
      prune();
      const previous = attempts.get(client);
      const blocked = (state) => ({
        ok: false, status: 429,
        retryAfter: Math.max(1, Math.ceil((state.resetAt - now()) / 1000)),
        error: "Bạn đã nhập sai quá nhiều lần. Vui lòng chờ rồi thử lại.",
      });
      if (previous?.count >= maxAttempts) return blocked(previous);
      const validShape = typeof candidate === "string" && /^\d{6}$/.test(candidate);
      const candidateHash = createHash("sha256").update(validShape ? candidate : "").digest();
      if (!validShape || !timingSafeEqual(candidateHash, pinHash)) {
        if (attempts.size >= 1000 && !attempts.has(client)) attempts.delete(attempts.keys().next().value);
        const state = previous || { count: 0, resetAt: now() + blockMs };
        state.count += 1;
        attempts.set(client, state);
        if (state.count >= maxAttempts) return blocked(state);
        return { ok: false, status: validShape ? 401 : 400, error: validShape ? "Mã truy cập không đúng." : "Mã truy cập phải gồm đúng 6 chữ số." };
      }
      attempts.delete(client);
      // Rotate the requesting browser's session without signing out the other household.
      const oldToken = getToken(req);
      if (oldToken) sessions.delete(tokenHash(oldToken));
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString("hex");
      sessions.set(tokenHash(token), now() + sessionTtlMs);
      return { ok: true, status: 200, cookie: cookie(token, Math.floor(sessionTtlMs / 1000)) };
    },
    logout(req) {
      const token = getToken(req);
      if (token) sessions.delete(tokenHash(token));
      return cookie("", 0);
    },
  };
}
