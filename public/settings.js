const errorEl = document.getElementById("error");

const themeOptions = document.getElementById("themeOptions");
const themeButtons = [...themeOptions.querySelectorAll(".theme-option")];

function setTheme(theme) {
  localStorage.setItem("theme", theme);
  document.documentElement.dataset.theme = theme;
  for (const btn of themeButtons) {
    const active = btn.dataset.theme === theme;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
  }
}

themeOptions.addEventListener("click", (e) => {
  const btn = e.target.closest(".theme-option");
  if (btn) setTheme(btn.dataset.theme);
});

setTheme(localStorage.getItem("theme") || "dark");

const accountHint = document.getElementById("accountHint");
const logoutBtn = document.getElementById("logoutBtn");
const adminRow = document.getElementById("adminRow");

async function loadAccount() {
  const me = await api("/auth/me");
  accountHint.textContent = `Logged in as ${me.username}.`;
  if (me.isAdmin) adminRow.style.display = "flex";
}

logoutBtn.addEventListener("click", async () => {
  logoutBtn.disabled = true;
  // Redirect regardless of outcome — an already-expired session means we're
  // effectively logged out either way.
  await api("/auth/logout", { method: "POST" }).catch(() => {});
  location.href = "/login";
});

loadAccount().catch((err) => showError(errorEl, err));
