let entries = [];

const errorEl = document.getElementById("error");
const tableEl = document.getElementById("table");
const rowsEl = document.getElementById("rows");
const emptyEl = document.getElementById("empty");
const footerEl = document.getElementById("footer");
const searchEl = document.getElementById("search");

const FILTER_STORAGE_KEY = "inventoryFilters";

/** An entry's stable key — the same series/issue pair the API addresses it by. */
function entryKey(e) {
  return `${e.series_id}/${e.issue}`;
}

function formatCount(n) {
  return n.toLocaleString();
}

function renderStats() {
  const copies = entries.reduce((sum, e) => sum + e.copies, 0);
  document.getElementById("statCopies").textContent = formatCount(copies);
  document.getElementById("statIssues").textContent = formatCount(entries.length);
  document.getElementById("statSeries").textContent = formatCount(new Set(entries.map((e) => e.series_id)).size);
  document.getElementById("statPublishers").textContent = formatCount(
    new Set(entries.map((e) => e.publisher.toLowerCase())).size
  );
}

/**
 * A dropdown checklist (button + panel of checkboxes) over a `.multi-select`
 * element. Nothing checked means "no filter" (everything shows), which the
 * button labels as the element's data-all-label.
 */
function createMultiSelect(rootEl, onChange) {
  const button = rootEl.querySelector(".multi-select-btn");
  const panel = rootEl.querySelector(".multi-select-panel");
  const { allLabel, noun, labelPrefix = "" } = rootEl.dataset;
  let values = [];
  let selected = new Set();

  function updateButton() {
    const picked = values.filter((v) => selected.has(v));
    button.textContent =
      picked.length === 0
        ? allLabel
        : picked.length <= 2
          ? picked.map((v) => labelPrefix + v).join(", ")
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
          <span>${escapeHtml(labelPrefix + v)}</span>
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

const publisherFilter = createMultiSelect(document.getElementById("publisherFilter"), onFiltersChanged);
const boxFilter = createMultiSelect(document.getElementById("boxFilter"), onFiltersChanged);

function renderFilterOptions() {
  const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  publisherFilter.setOptions([...new Set(entries.map((e) => e.publisher))].sort(byName));
  boxFilter.setOptions([...new Set(entries.map((e) => e.box))].sort(byName));
}

function filteredEntries() {
  const query = searchEl.value.trim().toLowerCase();
  const publishers = publisherFilter.selected();
  const boxes = boxFilter.selected();
  return entries.filter((e) => {
    if (publishers && !publishers.has(e.publisher)) return false;
    if (boxes && !boxes.has(e.box)) return false;
    if (!query) return true;
    // "batman 12" matches Batman #12: every whitespace-separated term must
    // appear in the publisher, the series, or (as "#12"/"12") the issue.
    const haystack = `${e.publisher} ${e.series} #${e.issue}`.toLowerCase();
    return query.split(/\s+/).every((term) => haystack.includes(term));
  });
}

// --- Sorting ---
// Clicking a column header sorts by it; clicking the same header again
// reverses the direction. Ties always fall back to publisher, series, then
// issue (ascending), so rows within e.g. one box stay in reading order.
const compareText = (a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
const SORT_COLUMNS = {
  publisher: { compare: (a, b) => compareText(a.publisher, b.publisher), firstDir: "asc" },
  series: { compare: (a, b) => compareText(a.series, b.series), firstDir: "asc" },
  issue: { compare: (a, b) => a.issue - b.issue, firstDir: "asc" },
  box: { compare: (a, b) => compareText(a.box, b.box), firstDir: "asc" },
  // Most copies first is the more useful first click for a count.
  copies: { compare: (a, b) => a.copies - b.copies, firstDir: "desc" },
};
const TIEBREAK_ORDER = ["publisher", "series", "issue"];
const DEFAULT_SORT = { key: "publisher", dir: "asc" };

let sort = { ...DEFAULT_SORT };
const sortHeaderEl = document.getElementById("sortHeader");

function sortEntries(list) {
  const primary = SORT_COLUMNS[sort.key].compare;
  const sign = sort.dir === "asc" ? 1 : -1;
  const tiebreaks = TIEBREAK_ORDER.filter((k) => k !== sort.key).map((k) => SORT_COLUMNS[k].compare);
  return [...list].sort((a, b) => {
    const result = primary(a, b) * sign;
    if (result !== 0) return result;
    for (const compare of tiebreaks) {
      const tie = compare(a, b);
      if (tie !== 0) return tie;
    }
    return 0;
  });
}

function renderSortHeader() {
  for (const th of sortHeaderEl.querySelectorAll("th[data-sort]")) {
    const isActive = th.dataset.sort === sort.key;
    th.classList.toggle("sorted", isActive);
    th.setAttribute("aria-sort", isActive ? (sort.dir === "asc" ? "ascending" : "descending") : "none");
    th.querySelector(".sort-btn").dataset.arrow = isActive ? (sort.dir === "asc" ? "\u25B2" : "\u25BC") : "";
  }
}

sortHeaderEl.addEventListener("click", (e) => {
  const th = e.target.closest("th[data-sort]");
  if (!th) return;
  const key = th.dataset.sort;
  sort =
    key === sort.key
      ? { key, dir: sort.dir === "asc" ? "desc" : "asc" }
      : { key, dir: SORT_COLUMNS[key].firstDir };
  onFiltersChanged();
});

function rowHtml(e) {
  return `
    <tr data-key="${escapeAttr(entryKey(e))}">
      <td class="muted">${escapeHtml(e.publisher)}</td>
      <td class="inventory-series">${escapeHtml(e.series)}</td>
      <td class="num">#${e.issue}</td>
      <td><span class="badge pending box-badge">${escapeHtml(e.box)}</span></td>
      <td>
        <div class="copies-stepper">
          <button type="button" class="stepper-btn copy-remove" aria-label="Remove one copy" title="Remove one copy">&minus;</button>
          <span class="copies-count">${e.copies}</span>
          <button type="button" class="stepper-btn copy-add" aria-label="Add one copy" title="Add one copy">+</button>
        </div>
      </td>
      <td class="row-actions">
        <a class="btn" href="/inventory/${e.series_id}/${e.issue}/edit">Edit</a>
        <button type="button" class="btn danger entry-delete">Delete</button>
      </td>
    </tr>
  `;
}

function render() {
  renderStats();
  renderSortHeader();
  const visible = sortEntries(filteredEntries());

  if (visible.length === 0) {
    tableEl.style.display = "none";
    footerEl.style.display = "none";
    emptyEl.style.display = "block";
    emptyEl.innerHTML =
      entries.length === 0
        ? 'The inventory is empty. <a href="/inventory/new">Add some comics</a>.'
        : "No issues match these filters.";
    return;
  }

  emptyEl.style.display = "none";
  tableEl.style.display = "table";
  rowsEl.innerHTML = visible.map(rowHtml).join("");

  const isFiltered = visible.length !== entries.length;
  footerEl.style.display = isFiltered ? "block" : "none";
  if (isFiltered) {
    const copies = visible.reduce((sum, e) => sum + e.copies, 0);
    footerEl.textContent = `Showing ${formatCount(visible.length)} of ${formatCount(entries.length)} issues (${formatCount(copies)} copies).`;
  }
}

function findEntry(el) {
  const key = el.closest("tr").dataset.key;
  return entries.find((e) => entryKey(e) === key);
}

/** Swaps an entry for its updated version (or drops it when `updated` is null) and re-renders. */
function replaceEntry(old, updated) {
  entries = updated ? entries.map((e) => (e === old ? updated : e)) : entries.filter((e) => e !== old);
  renderFilterOptions(); // may drop a filter value whose last issue just went away
  saveFilters();
  render();
}

async function withRowBusy(el, fn) {
  const buttons = el.closest("tr").querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  hideBanner(errorEl);
  try {
    await fn();
  } catch (err) {
    showError(errorEl, err);
    buttons.forEach((b) => (b.disabled = false));
  }
}

async function addCopy(btn) {
  const entry = findEntry(btn);
  await withRowBusy(btn, async () => {
    const { publisher, series, issue, box } = entry;
    const updated = await api("/inventory", {
      method: "POST",
      body: JSON.stringify({ publisher, series, issue, box, copies: 1 }),
    });
    replaceEntry(entry, updated);
  });
}

async function removeCopy(btn) {
  const entry = findEntry(btn);
  if (entry.copies === 1 && !confirm(`Remove the only copy of ${entry.series} #${entry.issue}?`)) return;
  await withRowBusy(btn, async () => {
    const { entry: updated } = await api(`/inventory/${entry.series_id}/${entry.issue}/remove-copy`, { method: "POST" });
    replaceEntry(entry, updated);
  });
}

async function deleteEntry(btn) {
  const entry = findEntry(btn);
  const copies = entry.copies === 1 ? "the only copy" : `all ${entry.copies} copies`;
  if (!confirm(`Delete ${copies} of ${entry.series} #${entry.issue}?`)) return;
  await withRowBusy(btn, async () => {
    await api(`/inventory/${entry.series_id}/${entry.issue}`, { method: "DELETE" });
    replaceEntry(entry, null);
  });
}

// One delegated listener instead of re-wiring every row on each render —
// the table can run to thousands of rows.
rowsEl.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  if (btn.classList.contains("copy-add")) addCopy(btn);
  else if (btn.classList.contains("copy-remove")) removeCopy(btn);
  else if (btn.classList.contains("entry-delete")) deleteEntry(btn);
});

// Filters survive navigating to the add/edit form and back.
function saveFilters() {
  sessionStorage.setItem(
    FILTER_STORAGE_KEY,
    JSON.stringify({
      search: searchEl.value,
      publishers: [...(publisherFilter.selected() ?? [])],
      boxes: [...(boxFilter.selected() ?? [])],
      sort,
    })
  );
}

function restoreFilters() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(FILTER_STORAGE_KEY) || "{}");
    searchEl.value = saved.search || "";
    if (SORT_COLUMNS[saved.sort?.key] && ["asc", "desc"].includes(saved.sort.dir)) {
      sort = { key: saved.sort.key, dir: saved.sort.dir };
    }
    return saved;
  } catch {
    return {};
  }
}

function onFiltersChanged() {
  saveFilters();
  render();
}

searchEl.addEventListener("input", onFiltersChanged);

async function load() {
  const saved = restoreFilters();
  entries = await api("/inventory");
  renderFilterOptions();
  if (Array.isArray(saved.publishers)) publisherFilter.setSelected(saved.publishers);
  if (Array.isArray(saved.boxes)) boxFilter.setSelected(saved.boxes);
  render();

  // Coming back from the edit form, put the edited row back on screen.
  const scrollY = Number(sessionStorage.getItem("inventoryScrollY"));
  if (scrollY) window.scrollTo(0, scrollY);
}

window.addEventListener("pagehide", () => sessionStorage.setItem("inventoryScrollY", String(window.scrollY)));

load().catch((err) => showError(errorEl, err));
