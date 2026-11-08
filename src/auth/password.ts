import bcrypt from "bcryptjs";
import crypto from "node:crypto";

const SALT_ROUNDS = 12;

/** A random, URL-safe password for a newly-created account (~96 bits of entropy). */
export function generatePassword(): string {
  return crypto.randomBytes(12).toString("base64url");
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
