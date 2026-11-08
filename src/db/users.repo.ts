import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { pool } from "./pool";
import { User } from "./types";

type UserRow = User & RowDataPacket;

export async function getUserByUsername(username: string): Promise<User | null> {
  const [rows] = await pool.query<UserRow[]>("SELECT * FROM users WHERE username = ?", [username]);
  return rows[0] ?? null;
}

export async function getUserById(id: number): Promise<User | null> {
  const [rows] = await pool.query<UserRow[]>("SELECT * FROM users WHERE id = ?", [id]);
  return rows[0] ?? null;
}

export async function countUsers(): Promise<number> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS count FROM users");
  return Number(rows[0].count);
}

export async function listUsers(): Promise<User[]> {
  const [rows] = await pool.query<UserRow[]>("SELECT * FROM users ORDER BY username ASC");
  return rows;
}

export async function createUser(username: string, passwordHash: string, isAdmin = false): Promise<User> {
  const [result] = await pool.query<ResultSetHeader>(
    "INSERT INTO users (username, password_hash, is_admin) VALUES (?, ?, ?)",
    [username, passwordHash, isAdmin]
  );
  const user = await getUserById(result.insertId);
  if (!user) throw new Error(`User ${result.insertId} vanished right after being created`);
  return user;
}

export async function updateUserAdmin(id: number, isAdmin: boolean): Promise<User | null> {
  const [result] = await pool.query<ResultSetHeader>("UPDATE users SET is_admin = ? WHERE id = ?", [isAdmin, id]);
  if (result.affectedRows === 0) return null;
  return getUserById(id);
}

export async function deleteUser(id: number): Promise<void> {
  await pool.query("DELETE FROM users WHERE id = ?", [id]);
}

export async function recordLogin(id: number): Promise<void> {
  await pool.query("UPDATE users SET last_login_at = NOW() WHERE id = ?", [id]);
}
