let entries = [];
let listings = [];
let selected = new Set(); // entry keys

const errorEl = document.getElementById("error");
const successEl = document.getElementById("success");
const tableEl = document.getElementById("table");
const rowsEl = document.getElementById("rows");
const emptyEl = document.getElementById("empty");
const footerEl = document.getElementById("footer");
const searchEl = document.getElementById("search");
const unlistedOnlyEl = document.getElementById("unlistedOnly");
const selectAllEl = document.getElementById("selectAll");
const bulkBarEl = document.getElementById("bulkBar");
const listingTargetEl = document.getElementById("listingTarget");
const newListingTitleEl = document.getElementById("newListingTitle");

const FILTER_STORAGE_KEY = "sellFilters";
const UNSORTED = "unsorted"; // the tier filter's value for "no tier yet"
const TIER_LABELS = { key: "Key", run: "Run", bulk: "Bulk", [UNSORTED]: "Unsorted" };

function entryKey(e) {
  return `${e.series_id}/${e.issue}`;
}

function estimateRange(list) {
  let low = 0;
  let high = 0;
  let any = false;
  for (const e of list) {
    if (e.est_low !== null) low += e.est_low * e.copies;
    if (e.est_high !== null) high += e.est_high * e.copies;
    if (e.est_low !== null || e.est_high !== null) any = true;
  }
  return any ? `est. ${formatMoney(low)}–${formatMoney(high)}` : "no estimates yet";
}

function copiesLabel(n) {
  return `${formatCount(n)} ${n === 1 ? "copy" : "copies"}`;
}

function renderStats() {
  for (const [tier, id] of [
    ["key", "statKey"],
    ["run", "statRun"],
    ["bulk", "statBulk"],
  ]) {
    const list = entries.filter((e) => e.tier === tier);
    document.getElementById(id).textContent = formatCount(list.reduce((sum, e) => sum + e.copies, 0));
    document.getElementById(`${id}Sub`).textContent = estimateRange(list);
  }
  const unsorted = entries.filter((e) => !e.tier);
  document.getElementById("statUnsorted").textContent = formatCount(unsorted.reduce((sum, e) => sum + e.copies, 0));
  document.getElementById("statUnsortedSub").textContent = `${formatCount(unsorted.length)} issues`;

  const sold = listings.filter((l) => l.status === "sold");
  const gross = sold.reduce((sum, l) => sum + (l.sold_price ?? 0), 0);
  const net = sold.reduce((sum, l) => sum + (l.sold_price ?? 0) - (l.fees ?? 0) - (l.shipping_cost ?? 0), 0);
  document.getElementById("statSold").textContent = formatMoney(net);
  document.getElementById("statSoldSub").textContent =
    sold.length === 0 ? "nothing sold yet" : `${sold.length} sale${sold.length === 1 ? "" : "s"} · ${formatMoney(gross)} gross`;
}

// --- Filters ---

const tierFilter = createMultiSelect(document.getElementById("tierFilter"), onFiltersChanged, TIER_LABELS);
const publisherFilter = createMultiSelect(document.getElementById("publisherFilter"), onFiltersChanged);
const boxFilter = createMultiSelect(document.getElementById("boxFilter"), onFiltersChanged);

function renderFilterOptions() {
  tierFilter.setOptions(["key", "run", "bulk", UNSORTED]);
  publisherFilter.setOptions([...new Set(entries.map((e) => e.publisher))].sort(compareText));
  boxFilter.setOptions([...new Set(entries.map((e) => e.box))].sort(compareText));
}

function filteredEntries() {
  const query = searchEl.value.trim().toLowerCase();
  const tiers = tierFilter.selected();
  const publishers = publisherFilter.selected();
  const boxes = boxFilter.selected();
  const unlistedOnly = unlistedOnlyEl.checked;
  return entries.filter((e) => {
    if (tiers && !tiers.has(e.tier ?? UNSORTED)) return false;
    if (publishers && !publishers.has(e.publisher)) return false;
    if (boxes && !boxes.has(e.box)) return false;
    if (unlistedOnly && e.listed >= e.copies) return false;
    if (!query) return true;
    // Same matching as the Inventory search, plus the note.
    const haystack = `${e.publisher} ${e.series} #${e.issue} ${e.note ?? ""}`.toLowerCase();
    return query.split(/\s+/).every((term) => haystack.includes(term));
  });
}

// --- Sorting (same scheme as inventory.js) ---

const TIER_ORDER = { key: 0, run: 1, bulk: 2 };
const SORT_COLUMNS = {
  publisher: { compare: (a, b) => compareText(a.publisher, b.publisher), firstDir: "asc" },
  series: { compare: (a, b) => compareText(a.series, b.series), firstDir: "asc" },
  issue: { compare: (a, b) => a.issue - b.issue, firstDir: "asc" },
  box: { compare: (a, b) => compareText(a.box, b.box), firstDir: "asc" },
  copies: { compare: (a, b) => a.copies - b.copies, firstDir: "desc" },
  tier: { compare: (a, b) => (TIER_ORDER[a.tier] ?? 3) - (TIER_ORDER[b.tier] ?? 3), firstDir: "asc" },
  // Highest estimate first; issues without one sort as zero.
  value: { compare: (a, b) => (a.est_high ?? a.est_low ?? 0) - (b.est_high ?? b.est_low ?? 0), firstDir: "desc" },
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
    th.querySelector(".sort-btn").dataset.arrow = isActive ? (sort.dir === "asc" ? "▲" : "▼") : "";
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

// --- Rows ---

function moneyValue(n) {
  return n === null ? "" : String(n);
}

function listedBadge(e) {
  if (e.listed === 0) return "";
  const href = e.listing_ids.length === 1 ? `/listings/${e.listing_ids[0]}` : "/listings";
  return `<a class="badge ok listed-badge" href="${href}">${e.listed} listed</a>`;
}

function rowHtml(e) {
  const key = entryKey(e);
  return `
    <tr data-key="${escapeAttr(key)}" class="${selected.has(key) ? "selected" : ""}">
      <td class="select-col"><input type="checkbox" class="row-select" ${selected.has(key) ? "checked" : ""} aria-label="Select ${escapeAttr(e.series)} #${e.issue}" /></td>
      <td class="muted">${escapeHtml(e.publisher)}</td>
      <td class="inventory-series">${escapeHtml(e.series)}</td>
      <td class="num">#${e.issue}</td>
      <td><span class="badge pending box-badge">${escapeHtml(e.box)}</span></td>
      <td class="num">${e.copies} ${listedBadge(e)}</td>
      <td>
        <select class="tier-select tier-${e.tier ?? UNSORTED}" data-field="tier" aria-label="Tier">
          <option value="" ${!e.tier ? "selected" : ""}>Unsorted</option>
          <option value="key" ${e.tier === "key" ? "selected" : ""}>Key</option>
          <option value="run" ${e.tier === "run" ? "selected" : ""}>Run</option>
          <option value="bulk" ${e.tier === "bulk" ? "selected" : ""}>Bulk</option>
        </select>
      </td>
      <td class="est-cell">
        <input type="text" class="money-input" data-field="estLow" inputmode="decimal" placeholder="low" value="${moneyValue(e.est_low)}" aria-label="Low estimate per copy" />
        <span class="muted">&ndash;</span>
        <input type="text" class="money-input" data-field="estHigh" inputmode="decimal" placeholder="high" value="${moneyValue(e.est_high)}" aria-label="High estimate per copy" />
      </td>
      <td><input type="text" class="note-input" data-field="note" maxlength="255" placeholder="Add a note" value="${escapeAttr(e.note ?? "")}" aria-label="Note" /></td>
    </tr>
  `;
}

let visible = [];

function render() {
  renderStats();
  renderSortHeader();
  visible = sortEntries(filteredEntries());

  if (visible.length === 0) {
    tableEl.style.display = "none";
    footerEl.style.display = "none";
    emptyEl.style.display = "block";
    emptyEl.innerHTML =
      entries.length === 0
        ? 'The inventory is empty. <a href="/inventory/new">Add some comics</a>.'
        : "No issues match these filters.";
  } else {
    emptyEl.style.display = "none";
    tableEl.style.display = "table";
    rowsEl.innerHTML = visible.map(rowHtml).join("");
    const isFiltered = visible.length !== entries.length;
    footerEl.style.display = isFiltered ? "block" : "none";
    if (isFiltered) {
      const copies = visible.reduce((sum, e) => sum + e.copies, 0);
      footerEl.textContent = `Showing ${formatCount(visible.length)} of ${formatCount(entries.length)} issues (${copiesLabel(copies)}).`;
    }
  }
  renderSelection();
}

function findEntry(el) {
  const key = el.closest("tr").dataset.key;
  return entries.find((e) => entryKey(e) === key);
}

/** Saves one row's tier, estimates and note, all together, whenever one of them changes. */
async function saveRow(tr) {
  const entry = findEntry(tr);
  const field = (name) => tr.querySelector(`[data-field="${name}"]`).value;
  hideBanner(errorEl);
  try {
    const updated = await api(`/sell/${entry.series_id}/${entry.issue}`, {
      method: "PUT",
      body: JSON.stringify({ tier: field("tier"), estLow: field("estLow"), estHigh: field("estHigh"), note: field("note") }),
    });
    entries = entries.map((e) => (e === entry ? updated : e));
    // Swap just this row so focus moves on naturally to the next field.
    const select = tr.querySelector(".tier-select");
    select.className = `tier-select tier-${updated.tier ?? UNSORTED}`;
    tr.querySelector('[data-field="estLow"]').value = moneyValue(updated.est_low);
    tr.querySelector('[data-field="estHigh"]').value = moneyValue(updated.est_high);
    tr.classList.remove("save-flash");
    void tr.offsetWidth; // restart the animation
    tr.classList.add("save-flash");
    renderStats();
  } catch (err) {
    showError(errorEl, err);
    tr.outerHTML = rowHtml(entry); // put the saved values back
  }
}

rowsEl.addEventListener("change", (e) => {
  const tr = e.target.closest("tr");
  if (!tr) return;
  if (e.target.classList.contains("row-select")) {
    const key = tr.dataset.key;
    if (e.target.checked) selected.add(key);
    else selected.delete(key);
    tr.classList.toggle("selected", e.target.checked);
    renderSelection();
    return;
  }
  if (e.target.dataset.field) saveRow(tr);
});

// Enter in an estimate or note field saves it (via change) without leaving the row.
rowsEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches("input[data-field]")) e.target.blur();
});

// --- Selection & bulk actions ---

function selectedEntries() {
  return entries.filter((e) => selected.has(entryKey(e)));
}

function renderSelection() {
  const picked = selectedEntries();
  bulkBarEl.hidden = picked.length === 0;
  const copies = picked.reduce((sum, e) => sum + e.copies, 0);
  const free = picked.reduce((sum, e) => sum + e.copies - e.listed, 0);
  document.getElementById("bulkCount").textContent =
    `${formatCount(picked.length)} issue${picked.length === 1 ? "" : "s"} selected · ${copiesLabel(copies)}` +
    (free !== copies ? ` (${formatCount(free)} unlisted)` : "");

  const visibleSelected = visible.filter((e) => selected.has(entryKey(e))).length;
  selectAllEl.checked = visible.length > 0 && visibleSelected === visible.length;
  selectAllEl.indeterminate = visibleSelected > 0 && visibleSelected < visible.length;
  newListingTitleEl.placeholder = defaultListingTitle(picked);
}

selectAllEl.addEventListener("change", () => {
  for (const e of visible) {
    if (selectAllEl.checked) selected.add(entryKey(e));
    else selected.delete(entryKey(e));
  }
  render();
});

function clearSelection() {
  selected = new Set();
  render();
}

document.getElementById("clearSelectionBtn").addEventListener("click", clearSelection);

function setBulkBusy(busy) {
  for (const el of bulkBarEl.querySelectorAll("button, select, input")) el.disabled = busy;
}

document.getElementById("bulkTierBtn").addEventListener("click", async () => {
  const picked = selectedEntries();
  const tier = document.getElementById("bulkTier").value || null;
  hideBanner(errorEl);
  hideBanner(successEl);
  setBulkBusy(true);
  try {
    await api("/sell/bulk-tier", {
      method: "POST",
      body: JSON.stringify({ tier, entries: picked.map((e) => ({ seriesId: e.series_id, issue: e.issue })) }),
    });
    const keys = new Set(picked.map(entryKey));
    entries = entries.map((e) => (keys.has(entryKey(e)) ? { ...e, tier } : e));
    showSuccess(successEl, `Set ${formatCount(picked.length)} issue${picked.length === 1 ? "" : "s"} to ${TIER_LABELS[tier ?? UNSORTED]}.`);
    clearSelection();
  } catch (err) {
    showError(errorEl, err);
  } finally {
    setBulkBusy(false);
  }
});

function defaultListingTitle(picked) {
  if (picked.length === 0) return "New listing title";
  if (picked.length === 1) return `${picked[0].series} #${picked[0].issue}`;
  const series = new Set(picked.map((e) => e.series));
  if (series.size === 1) {
    const issues = picked.map((e) => e.issue).sort((a, b) => a - b);
    return `${picked[0].series} #${issues[0]}–#${issues[issues.length - 1]} (${picked.length} issues)`;
  }
  return `${picked.length}-issue lot`;
}

function renderListingTargets() {
  const active = listings.filter((l) => l.status === "draft" || l.status === "listed");
  const current = listingTargetEl.value;
  listingTargetEl.innerHTML =
    `<option value="new">New listing…</option>` +
    active
      .map((l) => `<option value="${l.id}">${escapeHtml(l.title)} (${l.status === "draft" ? "Draft" : "Listed"})</option>`)
      .join("");
  if ([...listingTargetEl.options].some((o) => o.value === current)) listingTargetEl.value = current;
  newListingTitleEl.hidden = listingTargetEl.value !== "new";
}

listingTargetEl.addEventListener("change", () => {
  newListingTitleEl.hidden = listingTargetEl.value !== "new";
});

document.getElementById("addToListingBtn").addEventListener("click", async () => {
  const picked = selectedEntries();
  const allUnlisted = document.getElementById("copiesMode").value === "all";
  const requests = picked
    .map((e) => ({ entry: e, copies: allUnlisted ? e.copies - e.listed : Math.min(1, e.copies - e.listed) }))
    .filter((r) => r.copies > 0);
  hideBanner(errorEl);
  hideBanner(successEl);
  if (requests.length === 0) {
    showError(errorEl, "Every copy of the selected issues is already in a listing.");
    return;
  }

  const totalCopies = requests.reduce((sum, r) => sum + r.copies, 0);
  const isNew = listingTargetEl.value === "new";
  setBulkBusy(true);
  let created = null;
  try {
    let listingId = Number(listingTargetEl.value);
    if (isNew) {
      const kind = totalCopies === 1 ? "single" : requests.every((r) => r.entry.tier === "bulk") ? "bulk" : "lot";
      created = await api("/listings", {
        method: "POST",
        body: JSON.stringify({ title: newListingTitleEl.value.trim() || defaultListingTitle(picked), kind }),
      });
      listingId = created.id;
    }
    const listing = await api(`/listings/${listingId}/items`, {
      method: "POST",
      body: JSON.stringify({
        entries: requests.map((r) => ({ seriesId: r.entry.series_id, issue: r.entry.issue, copies: r.copies })),
      }),
    });
    successEl.innerHTML = `Added ${copiesLabel(totalCopies)} to <a href="/listings/${listing.id}">${escapeHtml(listing.title)}</a>.`;
    successEl.classList.add("show");
    newListingTitleEl.value = "";
    selected = new Set();
    await load();
  } catch (err) {
    // Don't leave behind the empty listing this attempt just created.
    if (created) await api(`/listings/${created.id}`, { method: "DELETE" }).catch(() => {});
    showError(errorEl, err);
  } finally {
    setBulkBusy(false);
  }
});

// --- Filter persistence & loading ---

function saveFilters() {
  sessionStorage.setItem(
    FILTER_STORAGE_KEY,
    JSON.stringify({
      search: searchEl.value,
      unlistedOnly: unlistedOnlyEl.checked,
      tiers: [...(tierFilter.selected() ?? [])],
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
    unlistedOnlyEl.checked = Boolean(saved.unlistedOnly);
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
unlistedOnlyEl.addEventListener("change", onFiltersChanged);

async function load() {
  [entries, listings] = await Promise.all([api("/sell"), api("/listings")]);
  // Drop selections whose issue has gone (e.g. sold elsewhere meanwhile).
  const keys = new Set(entries.map(entryKey));
  selected = new Set([...selected].filter((k) => keys.has(k)));
  renderFilterOptions();
  renderListingTargets();
  render();
}

async function init() {
  const saved = restoreFilters();
  await load();
  if (Array.isArray(saved.tiers)) tierFilter.setSelected(saved.tiers);
  if (Array.isArray(saved.publishers)) publisherFilter.setSelected(saved.publishers);
  if (Array.isArray(saved.boxes)) boxFilter.setSelected(saved.boxes);
  render();
}

init().catch((err) => showError(errorEl, err));
