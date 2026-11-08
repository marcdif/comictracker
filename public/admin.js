let users = [];
let selfId = null;

const errorEl = document.getElementById("error");
const tableEl = document.getElementById("table");
const emptyEl = document.getElementById("empty");
const rowsEl = document.getElementById("rows");
const newPasswordCard = document.getElementById("newPasswordCard");

function userRowHtml(u) {
  const isSelf = u.id === selfId;
  return `
    <tr data-id="${u.id}">
      <td>${escapeHtml(u.username)}${isSelf ? ' <span class="muted">(you)</span>' : ""}</td>
      <td class="muted">${u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never"}</td>
      <td>
        <label class="switch">
          <input type="checkbox" class="admin-toggle" ${u.isAdmin ? "checked" : ""} ${isSelf ? "disabled" : ""} />
          <span class="switch-track"><span class="switch-thumb"></span></span>
        </label>
      </td>
      <td>
        <button type="button" class="btn danger user-delete" ${isSelf ? "disabled" : ""}>Delete</button>
      </td>
    </tr>
  `;
}

function render() {
  if (users.length === 0) {
    tableEl.style.display = "none";
    emptyEl.style.display = "block";
    return;
  }
  emptyEl.style.display = "none";
  tableEl.style.display = "table";
  rowsEl.innerHTML = users.map(userRowHtml).join("");

  rowsEl.querySelectorAll(".admin-toggle").forEach((toggle) => {
    toggle.addEventListener("change", () => setAdmin(rowId(toggle), toggle.checked, toggle));
  });
  rowsEl.querySelectorAll(".user-delete").forEach((btn) => {
    btn.addEventListener("click", () => deleteUser(rowId(btn)));
  });
}

function rowId(el) {
  return Number(el.closest("tr").dataset.id);
}

async function load() {
  const [me, allUsers] = await Promise.all([api("/auth/me"), api("/admin/users")]);
  selfId = me.id;
  users = allUsers;
  render();
}

async function setAdmin(id, isAdmin, toggle) {
  toggle.disabled = true;
  try {
    const updated = await api(`/admin/users/${id}`, { method: "PATCH", body: JSON.stringify({ isAdmin }) });
    users = users.map((u) => (u.id === id ? updated : u));
    render();
  } catch (err) {
    showError(errorEl, err);
    toggle.checked = !isAdmin;
    toggle.disabled = false;
  }
}

async function deleteUser(id) {
  const user = users.find((u) => u.id === id);
  if (!user || !confirm(`Delete the account "${user.username}"? This can't be undone.`)) return;
  try {
    await api(`/admin/users/${id}`, { method: "DELETE" });
    users = users.filter((u) => u.id !== id);
    render();
  } catch (err) {
    showError(errorEl, err);
  }
}

document.getElementById("newUserBtn").addEventListener("click", async () => {
  const username = prompt("Username for the new account:")?.trim();
  if (!username) return;

  try {
    const created = await api("/admin/users", { method: "POST", body: JSON.stringify({ username }) });
    users = [...users, created].sort((a, b) => a.username.localeCompare(b.username));
    render();

    document.getElementById("newPasswordUsername").textContent = created.username;
    document.getElementById("newPasswordValue").textContent = created.password;
    newPasswordCard.style.display = "block";
  } catch (err) {
    showError(errorEl, err);
  }
});

document.getElementById("dismissNewPasswordBtn").addEventListener("click", () => {
  newPasswordCard.style.display = "none";
});

load().catch((err) => showError(errorEl, err));
