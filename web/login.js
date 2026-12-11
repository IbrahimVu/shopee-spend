import {
  apiFetch,
  saveSession,
  clearSession,
  hasSession,
  pageUrl,
  PAGES_MODE,
} from "./client.js";
const form = document.getElementById("login-form"),
  message = document.getElementById("message");
if (new URLSearchParams(location.search).get("role") === "owner")
  document.getElementById("username").value = "admin";
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.getElementById("submit");
  button.disabled = true;
  message.hidden = true;
  try {
    const response = await apiFetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: document.getElementById("username").value,
        password: document.getElementById("password").value,
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    saveSession(result);
    document.getElementById("password").value = "";
    location.assign(pageUrl(result.role === "owner" ? "manage" : "report"));
  } catch (error) {
    message.textContent = error.message || "Không đăng nhập được. Hãy thử lại.";
    message.hidden = false;
  } finally {
    button.disabled = false;
  }
});

if (PAGES_MODE && hasSession()) {
  apiFetch("/api/me")
    .then((r) => {
      if (r.ok) location.replace(pageUrl("report"));
      else clearSession();
    })
    .catch(() => {});
}
