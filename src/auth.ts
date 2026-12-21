import type { Env } from "./types";

export const SESSION_COOKIE = "subs_session";
const SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 天
// Workers 的 WebCrypto PBKDF2 上限为 100000 次迭代，超出会抛错。
const PBKDF2_ITERATIONS = 100_000;

export interface Credentials {
  id: number;
  username: string;
  salt: string; // base64
  hash: string; // base64
  iterations: number;
  createdAt: number;
}

export interface AuthUser {
  id: number;
  username: string;
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64ToBytes(str: string): Uint8Array {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hashPassword(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256
  );
  return bytesToB64(new Uint8Array(bits));
}

/* ----------------------------- 单用户凭据（存 D1 users 表） ----------------------------- */

interface UserRow {
  id: number;
  username: string;
  salt: string;
  hash: string;
  iterations: number;
  created_at: number;
}

export async function getCredentials(env: Env): Promise<Credentials | null> {
  const row = await env.SUBS.prepare(
    "SELECT id, username, salt, hash, iterations, created_at FROM users ORDER BY id LIMIT 1"
  ).first<UserRow>();
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    salt: row.salt,
    hash: row.hash,
    iterations: row.iterations,
    createdAt: row.created_at,
  };
}

export async function hasCredentials(env: Env): Promise<boolean> {
  const row = await env.SUBS.prepare("SELECT 1 AS ok FROM users LIMIT 1").first<{ ok: number }>();
  return row !== null;
}

/**
 * 首次初始化：单条 INSERT ... WHERE NOT EXISTS 原子完成；
 * 并发或重复初始化时只有第一个请求会写入，其余返回 null（→ 409）。
 */
export async function createInitialUser(
  env: Env,
  username: string,
  password: string
): Promise<AuthUser | null> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  const now = Date.now();
  const res = await env.SUBS.prepare(
    `INSERT INTO users (username, salt, hash, iterations, created_at, updated_at)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM users)`
  )
    .bind(username, bytesToB64(salt), hash, PBKDF2_ITERATIONS, now, now)
    .run();
  const changes = Number(res.meta?.changes ?? 0);
  if (changes < 1) return null;
  const id = Number(res.meta?.last_row_id ?? 0);
  if (!id) {
    const row = await env.SUBS.prepare("SELECT id FROM users ORDER BY id LIMIT 1").first<{ id: number }>();
    if (!row) return null;
    return { id: row.id, username };
  }
  return { id, username };
}

/** 更新凭据并吊销该用户全部会话（事务内完成）。 */
export async function updateCredentials(
  env: Env,
  userId: number,
  username: string,
  password: string
): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  const now = Date.now();
  await env.SUBS.batch([
    env.SUBS.prepare(
      "UPDATE users SET username = ?, salt = ?, hash = ?, iterations = ?, updated_at = ? WHERE id = ?"
    ).bind(username, bytesToB64(salt), hash, PBKDF2_ITERATIONS, now, userId),
    env.SUBS.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
  ]);
}

export async function verifyCredentials(
  env: Env,
  username: string,
  password: string
): Promise<AuthUser | null> {
  const cred = await getCredentials(env);
  if (!cred) return null;
  const hash = await hashPassword(password, b64ToBytes(cred.salt), cred.iterations);
  if (!timingSafeEqual(username, cred.username) || !timingSafeEqual(hash, cred.hash)) return null;
  return { id: cred.id, username: cred.username };
}

export async function verifyUserPassword(cred: Credentials, password: string): Promise<boolean> {
  const hash = await hashPassword(password, b64ToBytes(cred.salt), cred.iterations);
  return timingSafeEqual(hash, cred.hash);
}

/* ----------------------------- D1 会话（可吊销） ----------------------------- */

function newSessionId(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}

export function isValidSessionId(id: string): boolean {
  return /^[a-f0-9]{64}$/.test(id);
}

export async function createSession(env: Env, userId: number): Promise<string> {
  const id = newSessionId();
  const now = Date.now();
  await env.SUBS.prepare(
    "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)"
  )
    .bind(id, userId, now + SESSION_TTL_SEC * 1000, now)
    .run();
  return id;
}

export async function verifySession(env: Env, id: string): Promise<AuthUser | null> {
  if (!isValidSessionId(id)) return null;
  const row = await env.SUBS.prepare(
    `SELECT s.user_id AS user_id, s.expires_at AS expires_at, u.username AS username
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ?`
  )
    .bind(id)
    .first<{ user_id: number; expires_at: number; username: string }>();
  if (!row) return null;
  if (Date.now() > row.expires_at) {
    await env.SUBS.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
    return null;
  }
  return { id: row.user_id, username: row.username };
}

export async function destroySession(env: Env, id: string): Promise<void> {
  if (isValidSessionId(id)) {
    await env.SUBS.prepare("DELETE FROM sessions WHERE id = ?").bind(id).run();
  }
}

/* ----------------------------- Cookie & CSRF ----------------------------- */

export function getCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return null;
}

export function buildSessionCookie(token: string, secure: boolean): string {
  const attrs = [
    `${SESSION_COOKIE}=${token}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${SESSION_TTL_SEC}`,
  ];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  const attrs = [`${SESSION_COOKIE}=`, "HttpOnly", "SameSite=Strict", "Path=/", "Max-Age=0"];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

/** 校验来源，防 CSRF（检查 Origin 与 Sec-Fetch-Site）。 */
export function sameOrigin(request: Request, url: URL): boolean {
  const fetchSite = (request.headers.get("sec-fetch-site") || "").toLowerCase();
  if (fetchSite === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === url.host;
  } catch {
    return false;
  }
}
