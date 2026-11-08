let listings = [];

const errorEl = document.getElementById("error");
const tableEl = document.getElementById("table");
const rowsEl = document.getElementById("rows");
const emptyEl = document.getElementById("empty");
const tabsEl = document.getElementById("tabs");

const TAB_STORAGE_KEY = "listingsTab";
const STATUS_LABELS = { draft: "Draft", listed: "Listed", sold: "Sold", withdrawn: "Withdrawn" };
const STATUS_BADGE = { draft: "pending", listed: "listed", sold: "ok", withdrawn: "error" };
const KIND_LABELS = { single: "Single", lot: "Lot", bulk: "Bulk" };

let tab = "active";

const net = (l) => (l.sold_price ?? 0) - (l.fees ?? 0) - (l.shipping_cost ?? 0);
const plural = (n, word) => `${formatCount(n)} ${word}${n === 1 ? "" : "s"}`;

function renderStats() {
  const listed = listings.filter((l) => l.status === "listed");
  const priced = listed.filter((l) => l.asking_price !== null);
  document.getElementById("statAsking").textContent = formatMoney(priced.reduce((sum, l) => sum + l.asking_price, 0));
  document.getElementById("statAskingSub").textContent =
    `${plural(listed.length, "listing")}` + (priced.length < listed.length ? `, ${listed.length - priced.length} without a price` : "");

  const sold = listings.filter((l) => l.status === "sold");
  const gross = sold.reduce((sum, l) => sum + (l.sold_price ?? 0), 0);
  const costs = sold.reduce((sum, l) => sum + (l.fees ?? 0) + (l.shipping_cost ?? 0), 0);
  const copies = sold.reduce((sum, l) => sum + l.items, 0);
  document.getElementById("statGross").textContent = formatMoney(gross);
  document.getElementById("statGrossSub").textContent = `${plural(sold.length, "sale")} · ${formatCount(copies)} ${copies === 1 ? "copy" : "copies"}`;
  document.getElementById("statCosts").textContent = formatMoney(costs);
  document.getElementById("statCostsSub").textContent = gross > 0 ? `${Math.round((costs / gross) * 100)}% of gross` : "";
  document.getElementById("statNet").textContent = formatMoney(gross - costs);

  // Compare against the estimates of what sold, where there were any.
  const estimated = sold.filter((l) => l.est_low !== null || l.est_high !== null);
  document.getElementById("statNetSub").textContent = estimated.length
    ? `vs. est. ${formatMoney(estimated.reduce((s, l) => s + (l.est_low ?? 0), 0))}–${formatMoney(
        estimated.reduce((s, l) => s + (l.est_high ?? 0), 0)
      )}` + (estimated.length < sold.length ? ` for ${plural(estimated.length, "sale")}` : "")
    : "";
}

function renderTabs() {
  const counts = { active: 0, all: listings.length };
  for (const l of listings) {
    counts[l.status] = (counts[l.status] ?? 0) + 1;
    if (l.status === "draft" || l.status === "listed") counts.active += 1;
  }
  for (const btn of tabsEl.querySelectorAll(".tab")) {
    const status = btn.dataset.status;
    btn.classList.toggle("active", status === tab);
    btn.setAttribute("aria-selected", String(status === tab));
    const label = btn.textContent.replace(/\s*\(\d+\)$/, "");
    btn.textContent = `${label} (${counts[status] ?? 0})`;
  }
}

function inTab(l) {
  if (tab === "all") return true;
  if (tab === "active") return l.status === "draft" || l.status === "listed";
  return l.status === tab;
}

function estimateText(l) {
  if (l.est_low === null && l.est_high === null) return '<span class="muted">&ndash;</span>';
  if (l.est_low === l.est_high) return formatMoney(l.est_high);
  return `${formatMoney(l.est_low ?? 0)}&ndash;${formatMoney(l.est_high ?? 0)}`;
}

function rowHtml(l) {
  const isSold = l.status === "sold";
  const missing =
    !isSold && l.missing > 0
      ? ` <span class="badge error" title="Removed from the inventory since it was added">${l.missing} missing</span>`
      : "";
  const price = isSold
    ? `${formatMoney(l.sold_price)}<div class="muted cell-sub">net ${formatMoney(net(l))}</div>`
    : l.asking_price !== null
      ? `${formatMoney(l.asking_price)}<div class="muted cell-sub">asking</div>`
      : '<span class="muted">&ndash;</span>';
  const date = isSold ? l.sold_at : l.listed_at;
  return `
    <tr>
      <td>
        <a class="inventory-series" href="/listings/${l.id}">${escapeHtml(l.title)}</a>
        <div class="muted cell-sub">${KIND_LABELS[l.kind]}</div>
      </td>
      <td><span class="badge ${STATUS_BADGE[l.status]}">${STATUS_LABELS[l.status]}</span></td>
      <td>${l.channel ? escapeHtml(l.channel) : '<span class="muted">&ndash;</span>'}</td>
      <td class="num">${l.items}${missing}</td>
      <td class="num">${estimateText(l)}</td>
      <td class="num">${price}</td>
      <td class="muted">${date ?? "&ndash;"}</td>
    </tr>
  `;
}

function render() {
  renderStats();
  renderTabs();
  const visible = listings.filter(inTab);
  if (visible.length === 0) {
    tableEl.style.display = "none";
    emptyEl.style.display = "block";
    emptyEl.innerHTML =
      listings.length === 0
        ? 'No listings yet. Pick comics on the <a href="/sell">Sell</a> page and use <strong>Add to listing</strong>.'
        : "No listings with this status.";
    return;
  }
  emptyEl.style.display = "none";
  tableEl.style.display = "table";
  rowsEl.innerHTML = visible.map(rowHtml).join("");
}

tabsEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".tab");
  if (!btn) return;
  tab = btn.dataset.status;
  sessionStorage.setItem(TAB_STORAGE_KEY, tab);
  render();
});

async function load() {
  tab = sessionStorage.getItem(TAB_STORAGE_KEY) || "active";
  listings = await api("/listings");
  render();
}

load().catch((err) => showError(errorEl, err));
