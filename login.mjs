const form = document.getElementById("login-form");
const pin = document.getElementById("pin");
const submit = document.getElementById("login-submit");
const error = document.getElementById("login-error");
const toggle = document.getElementById("toggle-pin");
let pending = false;
let blockedUntil = 0;
let countdown;

function updateButton() {
  const remaining = Math.max(0, Math.ceil((blockedUntil - Date.now()) / 1000));
  submit.disabled = pending || pin.value.length !== 6 || remaining > 0;
  if (remaining) submit.textContent = `Thử lại sau ${remaining} giây`;
  else {
    submit.textContent = pending ? "Đang kiểm tra…" : "Vào Chia Điện ↗";
    if (countdown) { clearInterval(countdown); countdown = null; }
  }
}
pin.addEventListener("input", () => {
  pin.value = pin.value.replace(/\D/g, "").slice(0, 6);
  pin.removeAttribute("aria-invalid");
  error.hidden = true;
  updateButton();
});
toggle.addEventListener("click", () => {
  const reveal = pin.type === "password";
  pin.type = reveal ? "text" : "password";
  toggle.textContent = reveal ? "Ẩn" : "Hiện";
  toggle.setAttribute("aria-label", reveal ? "Ẩn mã truy cập" : "Hiện mã truy cập");
  toggle.setAttribute("aria-pressed", String(reveal));
  pin.focus();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (pending || blockedUntil > Date.now() || !/^\d{6}$/.test(pin.value)) return;
  pending = true;
  error.hidden = true;
  updateButton();
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: pin.value }),
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 429) {
        const retry = Math.min(3600, Math.max(1, Number(response.headers.get("Retry-After")) || 60));
        blockedUntil = Date.now() + retry * 1000;
        countdown = setInterval(updateButton, 1000);
      }
      throw new Error(result.error || "Không thể đăng nhập.");
    }
    pin.value = "";
    window.location.replace("/");
  } catch (failure) {
    pin.value = "";
    pin.setAttribute("aria-invalid", "true");
    error.textContent = failure.name === "TimeoutError" || failure.name === "TypeError"
      ? "Chưa kết nối được máy chủ. Vui lòng thử lại."
      : failure.message;
    error.hidden = false;
    pin.focus();
  } finally {
    pending = false;
    updateButton();
  }
});
window.addEventListener("pageshow", () => { pin.value = ""; updateButton(); });
