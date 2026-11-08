import { Router } from "express";
import { listUsers, getUserByUsername, createUser, updateUserAdmin, deleteUser } from "../../db/users.repo";
import { hashPassword, generatePassword } from "../../auth/password";
import { User } from "../../db/types";

export const adminRouter = Router();

function toPublicUser(u: User) {
  return { id: u.id, username: u.username, isAdmin: u.is_admin, lastLoginAt: u.last_login_at, createdAt: u.created_at };
}

adminRouter.get("/users", async (_req, res) => {
  const users = await listUsers();
  res.json(users.map(toPublicUser));
});

adminRouter.post("/users", async (req, res) => {
  const { username } = req.body ?? {};
  const trimmed = String(username ?? "").trim();
  if (!trimmed) {
    res.status(400).json({ error: "username is required" });
    return;
  }
  if (trimmed.length > 64) {
    res.status(400).json({ error: "username must be at most 64 characters" });
    return;
  }
  if (await getUserByUsername(trimmed)) {
    res.status(400).json({ error: `A user named "${trimmed}" already exists.` });
    return;
  }

  const password = generatePassword();
  const passwordHash = await hashPassword(password);
  const user = await createUser(trimmed, passwordHash, false);

  // The plaintext password is only ever available here, in this one
  // response — it isn't stored anywhere, so the admin must share it now.
  res.status(201).json({ ...toPublicUser(user), password });
});

adminRouter.patch("/users/:id", async (req, res) => {
  const id = Number(req.params.id);
  const { isAdmin } = req.body ?? {};
  if (typeof isAdmin !== "boolean") {
    res.status(400).json({ error: "isAdmin must be a boolean" });
    return;
  }
  if (id === req.userId) {
    res.status(400).json({ error: "You can't change your own admin access." });
    return;
  }

  const user = await updateUserAdmin(id, isAdmin);
  if (!user) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.json(toPublicUser(user));
});

adminRouter.delete("/users/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.userId) {
    res.status(400).json({ error: "You can't delete your own account." });
    return;
  }
  await deleteUser(id);
  res.status(204).end();
});
