const errorEl = document.getElementById("error");
const successEl = document.getElementById("success");
const form = document.getElementById("form");
const saveBtn = document.getElementById("saveBtn");
const deleteBtn = document.getElementById("deleteBtn");
const sellForm = document.getElementById("sellForm");
const sellBtn = document.getElementById("sellBtn");
const itemRowsEl = document.getElementById("itemRows");

// /listings/new, or /listings/:id
const segments = location.pathname.split("/").filter(Boolean);
const listingId = segments[1] === "new" ? null : segments[1];

const STATUS_LABELS = { draft: "Draft", listed: "Listed", sold: "Sold", withdrawn: "Withdrawn" };
const STATUS_BADGE = { draft: "pending", listed: "listed", sold: "ok", withdrawn: "error" };

let listing = null;

const field = (id) => document.getElementById(id);
const moneyValue = (n) => (n === null ? "" : String(n));

function render() {
  const isSold = listing.status === "sold";
  document.title = `ComicTracker — ${listing.title}`;
  field("pageTitle").textContent = listing.title;
  field("pageSubtitle").innerHTML = isSold
    ? `Sold on ${escapeHtml(listing.sold_at ?? "")}. Its copies have been removed from the inventory.`
    : 'Add comics from the <a href="/sell">Sell</a> page. Marking it sold removes its copies from the inventory.';

  const badge = field("statusBadge");
  badge.style.display = "";
  badge.className = `badge ${STATUS_BADGE[listing.status]}`;
  badge.textContent = STATUS_LABELS[listing.status];

  field("title").value = listing.title;
  field("kind").value = listing.kind;
  field("channel").value = listing.channel ?? "";
  field("askingPrice").value = moneyValue(listing.asking_price);
  field("listedAt").value = listing.listed_at ?? "";
  field("notes").value = listing.notes ?? "";
  // A sold listing's status is fixed; its sale figures become editable instead.
  field("statusField").style.display = isSold ? "none" : "";
  if (!isSold) field("status").value = listing.status;
  field("saleFields").hidden = !isSold;
  if (isSold) {
    field("editSoldPrice").value = moneyValue(listing.sold_price);
    field("editFees").value = moneyValue(listing.fees);
    field("editShipping").value = moneyValue(listing.shipping_cost);
    field("editSoldAt").value = listing.sold_at ?? "";
  }

  saveBtn.textContent = "Save changes";
  deleteBtn.style.display = isSold ? "none" : "";

  renderItems();
}

function estimateText(item) {
  if (item.est_low === null && item.est_high === null) return '<span class="muted">&ndash;</span>';
  if (item.est_low === item.est_high) return formatMoney(item.est_high);
  return `${formatMoney(item.est_low ?? 0)}&ndash;${formatMoney(item.est_high ?? 0)}`;
}

function renderItems() {
  const isSold = listing.status === "sold";
  const items = listing.item_list;
  field("itemsSection").style.display = "";
  field("itemsTable").style.display = items.length ? "table" : "none";
  field("itemsEmpty").style.display = items.length || isSold ? "none" : "block";

  itemRowsEl.innerHTML = items
    .map((item) => {
      const gone = !isSold && item.book_id === null;
      return `
        <tr data-id="${item.id}" class="${gone ? "item-missing" : ""}">
          <td><span class="badge pending box-badge">${escapeHtml(item.box)}</span></td>
          <td class="muted">${escapeHtml(item.publisher)}</td>
          <td class="inventory-series">
            ${escapeHtml(item.series)}
            ${gone ? '<div class="cell-sub error-text">No longer in the inventory</div>' : ""}
          </td>
          <td class="num">#${item.issue}</td>
          <td class="num">${estimateText(item)}</td>
          <td class="row-actions">${isSold ? "" : '<button type="button" class="btn item-remove">Remove</button>'}</td>
        </tr>`;
    })
    .join("");

  const low = items.reduce((sum, i) => sum + (i.est_low ?? 0), 0);
  const high = items.reduce((sum, i) => sum + (i.est_high ?? 0), 0);
  const copies = `${items.length} ${items.length === 1 ? "copy" : "copies"}`;
  field("itemsFooter").textContent =
    items.length === 0 ? "" : high > 0 ? `${copies} · estimated ${formatMoney(low)}–${formatMoney(high)} together` : copies;
  field("itemsFooter").style.display = items.length ? "block" : "none";

  // Mark sold: only for a draft/listed listing that still has copies to sell.
  const sellable = items.filter((i) => i.book_id !== null).length;
  const canSell = (listing.status === "draft" || listing.status === "listed") && sellable > 0;
  field("sellSection").style.display = canSell ? "" : "none";
  if (canSell) {
    if (!field("soldAt").value) field("soldAt").value = todayIso();
    if (!field("soldPrice").value && listing.asking_price !== null) field("soldPrice").value = listing.asking_price;
    sellBtn.textContent = `Mark sold & remove ${sellable} ${sellable === 1 ? "copy" : "copies"} from inventory`;
    const missing = items.length - sellable;
    field("sellHint").textContent =
      missing > 0
        ? `${missing} of this listing's copies are already gone from the inventory; only the other ${sellable} will be removed.`
        : "";
  }
}

function listingPayload() {
  const payload = {
    title: field("title").value,
    kind: field("kind").value,
    channel: field("channel").value,
    askingPrice: field("askingPrice").value,
    listedAt: field("listedAt").value,
    notes: field("notes").value,
  };
  if (!listing || listing.status !== "sold") payload.status = field("status").value;
  if (listing?.status === "sold") {
    Object.assign(payload, {
      soldPrice: field("editSoldPrice").value,
      fees: field("editFees").value,
      shippingCost: field("editShipping").value,
      soldAt: field("editSoldAt").value,
    });
  }
  return payload;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideBanner(errorEl);
  hideBanner(successEl);
  saveBtn.disabled = true;
  try {
    if (!listing) {
      const created = await api("/listings", { method: "POST", body: JSON.stringify(listingPayload()) });
      location.href = `/listings/${created.id}`;
      return;
    }
    listing = await api(`/listings/${listing.id}`, { method: "PATCH", body: JSON.stringify(listingPayload()) });
    render();
    showSuccess(successEl, "Saved.");
  } catch (err) {
    showError(errorEl, err);
  } finally {
    saveBtn.disabled = false;
  }
});

deleteBtn.addEventListener("click", async () => {
  if (!confirm(`Delete "${listing.title}"? Its comics stay in the inventory.`)) return;
  try {
    await api(`/listings/${listing.id}`, { method: "DELETE" });
    location.href = "/listings";
  } catch (err) {
    showError(errorEl, err);
  }
});

itemRowsEl.addEventListener("click", async (e) => {
  const btn = e.target.closest(".item-remove");
  if (!btn) return;
  const itemId = btn.closest("tr").dataset.id;
  btn.disabled = true;
  hideBanner(errorEl);
  try {
    await api(`/listings/${listing.id}/items/${itemId}`, { method: "DELETE" });
    listing = await api(`/listings/${listing.id}`);
    render();
  } catch (err) {
    showError(errorEl, err);
    btn.disabled = false;
  }
});

sellForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideBanner(errorEl);
  hideBanner(successEl);
  sellBtn.disabled = true;
  try {
    listing = await api(`/listings/${listing.id}/sell`, {
      method: "POST",
      body: JSON.stringify({
        soldPrice: field("soldPrice").value,
        fees: field("fees").value,
        shippingCost: field("shippingCost").value,
        soldAt: field("soldAt").value,
      }),
    });
    render();
    showSuccess(successEl, `Sold. ${listing.items} ${listing.items === 1 ? "copy was" : "copies were"} removed from the inventory.`);
    window.scrollTo(0, 0);
  } catch (err) {
    showError(errorEl, err);
  } finally {
    sellBtn.disabled = false;
  }
});

async function init() {
  if (!listingId) {
    field("title").focus();
    return;
  }
  listing = await api(`/listings/${listingId}`);
  render();
}

init().catch((err) => showError(errorEl, err));
