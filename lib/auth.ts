import { createHmac, timingSafeEqual } from "node:crypto";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { getAdminSessionVersion, getSessionSecret, normalizeUsername, verifyAdminLogin } from "@/lib/admin-users";
import { ADMIN_BASE_PATH, ADMIN_COOKIE_NAME, ADMIN_PANEL_PATH } from "@/lib/constants";

const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function sign(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

// Token: <username>.<expiresAt>.<version>.<hmac>. `version` changes with the password,
// so changing it (or deleting the user) closes existing sessions.
function createSessionToken(username: string, version: string) {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE;
  const payload = `${username}.${expiresAt}.${version}`;
  return `${payload}.${sign(payload, getSessionSecret())}`;
}

function isValidSessionToken(token: string | undefined) {
  if (!token) return false;

  const lastDot = token.lastIndexOf(".");
  if (lastDot < 0) return false;

  const payload = token.slice(0, lastDot);
  const signature = token.slice(lastDot + 1);
  if (!safeEqual(signature, sign(payload, getSessionSecret()))) return false;

  const parts = payload.split(".");
  const version = parts.pop();
  const expiresAt = parts.pop();
  const username = parts.join(".");

  return Number(expiresAt) > Date.now() / 1000 && version === getAdminSessionVersion(username);
}

export async function isAdminAuthenticated() {
  const cookieStore = await cookies();
  return isValidSessionToken(cookieStore.get(ADMIN_COOKIE_NAME)?.value);
}

export async function requireAdmin() {
  if (!(await isAdminAuthenticated())) {
    redirect(ADMIN_BASE_PATH);
  }
}

export async function loginAdmin(username: string, password: string) {
  const version = verifyAdminLogin(username, password);
  if (!version) return false;

  const cookieStore = await cookies();
  cookieStore.set(ADMIN_COOKIE_NAME, createSessionToken(normalizeUsername(username), version), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });

  return true;
}

export async function logoutAdmin() {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_COOKIE_NAME);
}

export async function redirectIfAdmin() {
  if (await isAdminAuthenticated()) {
    redirect(ADMIN_PANEL_PATH);
  }
}
