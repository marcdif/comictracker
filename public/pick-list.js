const errorEl = document.getElementById("error");
const boxesEl = document.getElementById("boxes");
const emptyEl = document.getElementById("empty");

function boxHtml(box, items) {
  const rows = items
    .map(
      (item) => `
        <tr>
          <td class="select-col"><input type="checkbox" aria-label="Pulled ${escapeAttr(item.series)} #${item.issue}" /></td>
          <td class="inventory-series">${escapeHtml(item.series)}</td>
          <td class="num">#${item.issue}</td>
          <td class="muted">${escapeHtml(item.publisher)}</td>
          <td><a href="/listings/${item.listing_id}">${escapeHtml(item.listing_title)}</a></td>
        </tr>`
    )
    .join("");
  return `
    <section class="pick-box">
      <h2 class="section-title">Box ${escapeHtml(box)} <span class="muted">&middot; ${items.length} ${items.length === 1 ? "copy" : "copies"}</span></h2>
      <div class="card">
        <div class="table-scroll">
          <table class="inventory-table">
            <thead>
              <tr>
                <th class="select-col"></th>
                <th>Series</th>
                <th class="num">Issue</th>
                <th>Publisher</th>
                <th>Listing</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </section>`;
}

async function load() {
  const items = await api("/listings/pick-list"); // already in box, then reading, order
  if (items.length === 0) {
    emptyEl.style.display = "block";
    return;
  }
  const byBox = new Map();
  for (const item of items) {
    if (!byBox.has(item.box)) byBox.set(item.box, []);
    byBox.get(item.box).push(item);
  }
  boxesEl.innerHTML = [...byBox].map(([box, list]) => boxHtml(box, list)).join("");
  const listings = new Set(items.map((i) => i.listing_id)).size;
  document.getElementById("subtitle").textContent =
    `${items.length} ${items.length === 1 ? "copy" : "copies"} for ${listings} listing${listings === 1 ? "" : "s"}, ` +
    `across ${byBox.size} box${byBox.size === 1 ? "" : "es"}. Tick each one off as you pull it.`;
}

document.getElementById("printBtn").addEventListener("click", () => window.print());

load().catch((err) => showError(errorEl, err));
