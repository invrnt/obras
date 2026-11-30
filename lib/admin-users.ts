/**
 * Admin accounts stored in SQLite (scrypt-hashed passwords) and the session
 * signing secret. Plain node: shared by the Next.js app and the `obras` CLI.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { dbExecuteSync, dbFirstSync, dbQuerySync } from "@/lib/db";
import { getDataDir } from "@/lib/paths";

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const MIN_PASSWORD_LENGTH = 8;
const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,31}$/;

export type AdminUser = { username: string; createdAt: string; updatedAt: string };

type AdminRow = { username: string; password_hash: string; created_at: string; updated_at: string };

export class AdminUserError extends Error {}

export function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

function validateUsername(username: string) {
  if (!USERNAME_PATTERN.test(username)) {
    throw new AdminUserError("Usuario inválido: 2–32 caracteres, minúsculas, números, punto, guion o guion bajo.");
  }
}

function validatePassword(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AdminUserError(`La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`);
  }
}

export function hashPassword(password: string) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

function verifyHash(password: string, stored: string) {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = crypto.scryptSync(password, Buffer.from(salt, "base64url"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Used when the user does not exist, so a failed login always costs one scrypt.
let dummyHash: string | undefined;

export function generatePassword() {
  return crypto.randomBytes(12).toString("base64url");
}

function toUser(row: AdminRow): AdminUser {
  return { username: row.username, createdAt: row.created_at, updatedAt: row.updated_at };
}

function findRow(username: string) {
  return dbFirstSync<AdminRow>(`SELECT * FROM admin_users WHERE username = ?`, [normalizeUsername(username)]);
}

export function listAdminUsers(): AdminUser[] {
  return dbQuerySync<AdminRow>(`SELECT * FROM admin_users ORDER BY username`).map(toUser);
}

export function countAdminUsers() {
  return Number(dbFirstSync<{ n: number }>(`SELECT COUNT(*) AS n FROM admin_users`)?.n ?? 0);
}

export function createAdminUser(rawUsername: string, password: string): AdminUser {
  const username = normalizeUsername(rawUsername);
  validateUsername(username);
  validatePassword(password);
  if (findRow(username)) throw new AdminUserError(`Ya existe el usuario admin "${username}".`);
  dbExecuteSync(`INSERT INTO admin_users (username, password_hash) VALUES (?, ?)`, [username, hashPassword(password)]);
  return toUser(findRow(username)!);
}

export function setAdminPassword(rawUsername: string, password: string) {
  const username = normalizeUsername(rawUsername);
  validatePassword(password);
  const result = dbExecuteSync(
    `UPDATE admin_users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE username = ?`,
    [hashPassword(password), username],
  );
  if (!result.changes) throw new AdminUserError(`No existe el usuario admin "${username}".`);
}

export function removeAdminUser(rawUsername: string) {
  const username = normalizeUsername(rawUsername);
  const result = dbExecuteSync(`DELETE FROM admin_users WHERE username = ?`, [username]);
  if (!result.changes) throw new AdminUserError(`No existe el usuario admin "${username}".`);
}

/** Returns the session version (changes with the password) or null if the login is wrong. */
export function verifyAdminLogin(username: string, password: string): string | null {
  const row = findRow(username);
  dummyHash ??= hashPassword(crypto.randomBytes(16).toString("hex"));
  const ok = verifyHash(password, row?.password_hash ?? dummyHash);
  return row && ok ? sessionVersion(row.password_hash) : null;
}

/** Session version for an existing user, or null if the user no longer exists. */
export function getAdminSessionVersion(username: string): string | null {
  const row = findRow(username);
  return row ? sessionVersion(row.password_hash) : null;
}

function sessionVersion(passwordHash: string) {
  return crypto.createHash("sha256").update(passwordHash).digest("base64url").slice(0, 12);
}

/** SESSION_SECRET from the env file the server uses (OBRAS_ENV_FILE), so the CLI signs like the server. */
function readSecretFromEnvFile() {
  const file = process.env.OBRAS_ENV_FILE || path.join(os.homedir(), ".config/obras/server.env");
  try {
    const line = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .find((entry) => entry.startsWith("SESSION_SECRET="));
    return line ? line.slice("SESSION_SECRET=".length).trim() : "";
  } catch {
    return "";
  }
}

/**
 * Signing secret for admin sessions and print tokens: SESSION_SECRET, else the one in
 * OBRAS_ENV_FILE (default ~/.config/obras/server.env), else a random one persisted in
 * <data>/session-secret (shared by the server and the CLI through the data dir).
 */
export function getSessionSecret() {
  const fromEnv = process.env.SESSION_SECRET || readSecretFromEnvFile();
  if (fromEnv) return fromEnv;
  const file = path.join(getDataDir(), "session-secret");
  if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").trim();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const secret = crypto.randomBytes(32).toString("base64url");
  try {
    fs.writeFileSync(file, `${secret}\n`, { mode: 0o600, flag: "wx" });
    return secret;
  } catch {
    return fs.readFileSync(file, "utf8").trim(); // created concurrently
  }
}
