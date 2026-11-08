const errorEl = document.getElementById("error");

document.getElementById("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const data = new FormData(form);

  try {
    await api("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
    });
    location.href = "/inventory";
  } catch (err) {
    showError(errorEl, err);
  }
});
