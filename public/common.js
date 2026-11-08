async function api(path, options) {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  // A session that's missing or expired mid-use should bounce back to the
  // login page rather than surface as an inline error banner (the login
  // page itself hits /api/auth/login, which 401s on bad credentials — don't
  // redirect away from it in that case).
  if (res.status === 401 && location.pathname !== "/login") {
    location.href = "/login";
    return new Promise(() => {}); // navigation is in flight; don't resolve into a broken render
  }
  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    throw new Error(body?.error || `Request failed: HTTP ${res.status}`);
  }
  return body;
}

function formatDateTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

/** Like escapeHtml, but also safe to interpolate inside a double-quoted HTML attribute. */
function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, "&quot;");
}

function showError(el, err) {
  el.textContent = err instanceof Error ? err.message : String(err);
  el.classList.add("show");
}

function showSuccess(el, message) {
  el.textContent = message;
  el.classList.add("show");
}

function hideBanner(el) {
  el.textContent = "";
  el.classList.remove("show");
}

(function initSidebar() {
  const hamburger = document.getElementById("hamburgerBtn");
  const sidebar = document.getElementById("sidebar");
  const overlay = document.getElementById("sidebarOverlay");
  if (!hamburger || !sidebar || !overlay) return;

  // While open, the button relocates into the drawer's top-right corner and
  // becomes a close (×) button instead of staying pinned over the logo/first
  // link — see .hamburger.open in styles.css for the position change.
  function setOpen(open) {
    sidebar.classList.toggle("open", open);
    overlay.classList.toggle("show", open);
    hamburger.classList.toggle("open", open);
    hamburger.textContent = open ? "×" : "☰";
    hamburger.setAttribute("aria-label", open ? "Close menu" : "Toggle menu");
  }

  function closeSidebar() {
    setOpen(false);
  }

  hamburger.addEventListener("click", () => {
    setOpen(!sidebar.classList.contains("open"));
  });
  overlay.addEventListener("click", closeSidebar);
})();
