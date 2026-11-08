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

function formatCount(n) {
  return n.toLocaleString();
}

/** "$1,234" (whole dollars) or "$12.50"; "–" for null. */
function formatMoney(n) {
  if (n === null || n === undefined) return "\u2013";
  const cents = Math.round(n * 100) % 100 !== 0;
  return n.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

/** Today's date as YYYY-MM-DD in the browser's time zone, for date inputs. */
function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Natural, case-insensitive text order ("Box 2" before "Box 10"). */
const compareText = (a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

/**
 * A dropdown checklist (button + panel of checkboxes) over a `.multi-select`
 * element. Nothing checked means "no filter" (everything shows), which the
 * button labels as the element's data-all-label. Shared by the Inventory and
 * Sell pages.
 */
function createMultiSelect(rootEl, onChange, labels = {}) {
  const button = rootEl.querySelector(".multi-select-btn");
  const panel = rootEl.querySelector(".multi-select-panel");
  const { allLabel, noun, labelPrefix = "" } = rootEl.dataset;
  // `labels` optionally maps a value to its display text (e.g. "key" → "Key").
  const labelOf = (v) => labelPrefix + (labels[v] ?? v);
  let values = [];
  let selected = new Set();

  function updateButton() {
    const picked = values.filter((v) => selected.has(v));
    button.textContent =
      picked.length === 0
        ? allLabel
        : picked.length <= 2
          ? picked.map(labelOf).join(", ")
          : `${picked.length} ${noun}`;
    rootEl.classList.toggle("active", picked.length > 0);
  }

  function renderPanel() {
    panel.innerHTML =
      `<div class="multi-select-actions">
        <button type="button" class="multi-select-all">Select all</button>
        <button type="button" class="multi-select-clear">Clear</button>
      </div>` +
      values
        .map(
          (v) => `
        <label class="multi-select-option">
          <input type="checkbox" value="${escapeAttr(v)}" ${selected.has(v) ? "checked" : ""} />
          <span>${escapeHtml(labelOf(v))}</span>
        </label>`
        )
        .join("");
  }

  function setOpen(open) {
    panel.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  }

  function changed() {
    updateButton();
    onChange();
  }

  button.addEventListener("click", () => setOpen(panel.hidden));
  panel.addEventListener("change", (e) => {
    const box = e.target.closest("input[type=checkbox]");
    if (!box) return;
    if (box.checked) selected.add(box.value);
    else selected.delete(box.value);
    changed();
  });
  panel.addEventListener("click", (e) => {
    const all = e.target.closest(".multi-select-all");
    const clear = e.target.closest(".multi-select-clear");
    if (!all && !clear) return;
    selected = new Set(all ? values : []);
    renderPanel();
    changed();
  });
  document.addEventListener("click", (e) => {
    if (!rootEl.contains(e.target)) setOpen(false);
  });
  rootEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) {
      setOpen(false);
      button.focus();
    }
  });

  return {
    /** Replaces the option list, dropping any selection that no longer exists. */
    setOptions(newValues) {
      values = newValues;
      selected = new Set([...selected].filter((v) => values.includes(v)));
      renderPanel();
      updateButton();
    },
    setSelected(list) {
      selected = new Set(list.filter((v) => values.includes(v)));
      renderPanel();
      updateButton();
    },
    /** The checked values, or null when nothing is checked (= no filter). */
    selected() {
      return selected.size ? selected : null;
    },
  };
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
