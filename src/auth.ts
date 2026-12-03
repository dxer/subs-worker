import type { Env } from "./types";

export const SESSION_COOKIE = "subs_session";
const SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 天
const SESSION_PREFIX = "sess:";
const CRED_KEY = "auth:credentials";
// Workers 的 WebCrypto PBKDF2 上限为 100000 次迭代，超出会抛错。
const PBKDF2_ITERATIONS = 100_000;

export interface Credentials {
  username: string;
  salt: string; // base64
  hash: string; // base64
  iterations: number;
  createdAt: number;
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

/* ----------------------------- 凭据（存 KV） ----------------------------- */

export async function getCredentials(env: Env): Promise<Credentials | null> {
  const raw = await env.SUBS.get(CRED_KEY);
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (
      c &&
      typeof c.username === "string" &&
      typeof c.salt === "string" &&
      typeof c.hash === "string" &&
      typeof c.iterations === "number"
    ) {
      return c as Credentials;
    }
    return null;
  } catch {
    return null;
  }
}

export async function hasCredentials(env: Env): Promise<boolean> {
  return (await getCredentials(env)) !== null;
}

export async function saveCredentials(env: Env, username: string, password: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  const cred: Credentials = {
    username,
    salt: bytesToB64(salt),
    hash,
    iterations: PBKDF2_ITERATIONS,
    createdAt: Date.now(),
  };
  await env.SUBS.put(CRED_KEY, JSON.stringify(cred));
}

export async function verifyCredentials(env: Env, username: string, password: string): Promise<boolean> {
  const cred = await getCredentials(env);
  if (!cred) return false;
  const hash = await hashPassword(password, b64ToBytes(cred.salt), cred.iterations);
  return timingSafeEqual(username, cred.username) && timingSafeEqual(hash, cred.hash);
}

export async function verifyUserPassword(cred: Credentials, password: string): Promise<boolean> {
  const hash = await hashPassword(password, b64ToBytes(cred.salt), cred.iterations);
  return timingSafeEqual(hash, cred.hash);
}

/** 忘记密码时清除凭据，下次访问会重新进入初始化。 */
export async function resetCredentials(env: Env): Promise<void> {
  await env.SUBS.delete(CRED_KEY);
}

/* ----------------------------- KV 会话（可吊销） ----------------------------- */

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

export async function createSession(env: Env, user: string): Promise<string> {
  const id = newSessionId();
  await env.SUBS.put(
    SESSION_PREFIX + id,
    JSON.stringify({ u: user, exp: Date.now() + SESSION_TTL_SEC * 1000 }),
    { expirationTtl: SESSION_TTL_SEC }
  );
  return id;
}

export async function verifySession(env: Env, id: string): Promise<string | null> {
  if (!isValidSessionId(id)) return null;
  const raw = await env.SUBS.get(SESSION_PREFIX + id);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (typeof data.exp !== "number" || Date.now() > data.exp) return null;
    return typeof data.u === "string" ? data.u : null;
  } catch {
    return null;
  }
}

export async function destroySession(env: Env, id: string): Promise<void> {
  if (isValidSessionId(id)) await env.SUBS.delete(SESSION_PREFIX + id);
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
