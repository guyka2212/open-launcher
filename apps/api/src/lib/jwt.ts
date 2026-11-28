import { base64url, safeEqual } from "./crypto";

const enc = new TextEncoder();
const dec = new TextDecoder();

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string) {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(secret, k);
  }
  return k;
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

const HEADER = base64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));

/** HS256 JWT. `exp`/`iat` are seconds. */
export async function signJwt(payload: Record<string, unknown>, secret: string): Promise<string> {
  const body = base64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`${HEADER}.${body}`));
  return `${HEADER}.${body}.${base64url(sig)}`;
}

/** Returns the payload when the signature is valid and `exp` is after `nowMs`; otherwise null. */
export async function verifyJwt<T extends { exp: number }>(token: string, secret: string, nowMs: number): Promise<T | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, b, s] = parts as [string, string, string];
  if (h !== HEADER) return null; // rejects alg=none and any other algorithm
  const expected = base64url(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`${h}.${b}`)));
  if (!safeEqual(expected, s)) return null;
  try {
    const payload = JSON.parse(dec.decode(b64urlDecode(b))) as T;
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= nowMs) return null;
    return payload;
  } catch {
    return null;
  }
}
