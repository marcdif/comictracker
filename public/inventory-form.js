const errorEl = document.getElementById("error");
const successEl = document.getElementById("success");
const form = document.getElementById("form");
const seriesEl = document.getElementById("series");
const publisherEl = document.getElementById("publisher");
const publisherHint = document.getElementById("publisherHint");
const issueEl = document.getElementById("issue");
const boxEl = document.getElementById("box");
const copiesEl = document.getElementById("copies");
const submitBtn = document.getElementById("submitBtn");
const finishBtn = document.getElementById("finishBtn");
const deleteBtn = document.getElementById("deleteBtn");

// /inventory/new, or /inventory/:seriesId/:issue/edit
const segments = location.pathname.split("/").filter(Boolean);
const isEdit = segments.length === 4 && segments[3] === "edit";
const entryPath = isEdit ? `/inventory/${segments[1]}/${segments[2]}` : null;

let knownSeries = []; // [{ id, title, publisher }]
let original = null; // the entry being edited

function findSeries(title) {
  const needle = title.trim().toLowerCase();
  return needle ? knownSeries.find((s) => s.title.toLowerCase() === needle) : undefined;
}

// Picking a series that's already in the collection fills in (and explains)
// its publisher, since a series can only be filed under one publisher.
function syncPublisherFromSeries() {
  const match = findSeries(seriesEl.value);
  publisherHint.textContent = "";
  if (!match) return;

  const isOwnSeries = isEdit && original && match.id === original.series_id;
  if (isOwnSeries) {
    if (publisherEl.value.trim() !== match.publisher) {
      publisherHint.textContent = `Changing the publisher updates it for every issue of ${match.title}.`;
    }
    return;
  }
  publisherEl.value = match.publisher;
  publisherHint.textContent = `${match.title} is filed under ${match.publisher}.`;
}

seriesEl.addEventListener("change", syncPublisherFromSeries);
publisherEl.addEventListener("input", syncPublisherFromSeries);
boxEl.addEventListener("input", () => {
  boxEl.value = boxEl.value.toUpperCase();
});

async function loadSuggestions() {
  const [series, publishers] = await Promise.all([api("/inventory/series"), api("/inventory/publishers")]);
  knownSeries = series;
  document.getElementById("seriesList").innerHTML = series
    .map((s) => `<option value="${escapeAttr(s.title)}"></option>`)
    .join("");
  document.getElementById("publisherList").innerHTML = publishers
    .map((p) => `<option value="${escapeAttr(p)}"></option>`)
    .join("");
}

async function init() {
  await loadSuggestions();

  if (!isEdit) {
    seriesEl.focus();
    return;
  }

  document.getElementById("pageTitle").textContent = "Edit issue";
  document.getElementById("pageSubtitle").textContent =
    "Move this issue to a different series, number, or box, or change how many copies you have.";
  document.getElementById("copiesLabel").textContent = "Copies";
  document.title = "ComicTracker — Edit issue";
  submitBtn.textContent = "Save changes";
  finishBtn.style.display = "none";

  original = await api(entryPath);
  seriesEl.value = original.series;
  publisherEl.value = original.publisher;
  issueEl.value = original.issue;
  boxEl.value = original.box;
  copiesEl.value = original.copies;

  deleteBtn.style.display = "";
  deleteBtn.addEventListener("click", async () => {
    const copies = original.copies === 1 ? "the only copy" : `all ${original.copies} copies`;
    if (!confirm(`Delete ${copies} of ${original.series} #${original.issue}?`)) return;
    try {
      await api(entryPath, { method: "DELETE" });
      location.href = "/inventory";
    } catch (err) {
      showError(errorEl, err);
    }
  });
}

init().catch((err) => showError(errorEl, err));

function setBusy(busy) {
  for (const btn of [submitBtn, finishBtn, deleteBtn]) btn.disabled = busy;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  hideBanner(errorEl);
  hideBanner(successEl);
  // Enter in a field submits via the first submit button ("add another").
  const next = e.submitter?.dataset.next ?? "another";

  const payload = {
    series: seriesEl.value,
    publisher: publisherEl.value,
    issue: issueEl.value,
    box: boxEl.value,
    copies: copiesEl.value,
  };

  setBusy(true);
  try {
    if (isEdit) {
      await api(entryPath, { method: "PATCH", body: JSON.stringify(payload) });
      location.href = "/inventory";
      return;
    }

    const entry = await api("/inventory", { method: "POST", body: JSON.stringify(payload) });
    if (next === "finish") {
      location.href = "/inventory";
      return;
    }

    // Stay for the next issue: keep series/publisher/box, clear the rest.
    const added = Number(payload.copies) === 1 ? "Added" : `Added ${payload.copies} copies of`;
    const total = entry.copies === 1 ? "" : ` — ${entry.copies} copies total`;
    showSuccess(successEl, `${added} ${entry.series} #${entry.issue} to Box ${entry.box}${total}.`);
    issueEl.value = "";
    copiesEl.value = 1;
    issueEl.focus();
    loadSuggestions().catch(() => {}); // pick up a just-created series/publisher
  } catch (err) {
    showError(errorEl, err);
  } finally {
    setBusy(false);
  }
});
