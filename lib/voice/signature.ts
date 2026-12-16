import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Vobiz webhook signatures (https://www.vobiz.ai/docs/concepts/validating-callbacks):
 *   X-Vobiz-Signature-V3 = base64(HMAC-SHA256(auth_token, baseUrl + "." + X-Vobiz-Signature-V3-Nonce))
 *   X-Vobiz-Signature-V2 = base64(HMAC-SHA256(auth_token, baseUrl + X-Vobiz-Signature-V2-Nonce))  (fallback)
 * baseUrl is scheme://host/path of the URL Vobiz was given, without the query string.
 * The body isn't signed and the nonce has no timestamp, so reused nonces are rejected as replays.
 */
export function signV3(token: string, baseUrl: string, nonce: string): string {
  return createHmac("sha256", token).update(`${baseUrl}.${nonce}`).digest("base64");
}
export function signV2(token: string, baseUrl: string, nonce: string): string {
  return createHmac("sha256", token).update(`${baseUrl}${nonce}`).digest("base64");
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export type SignatureCheck = { ok: true; present: boolean } | { ok: false; present: boolean; reason: string };

export class NonceCache {
  private seen = new Map<string, number>();
  constructor(
    private readonly ttlMs = 24 * 3600_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** True if the nonce was seen before. Records it otherwise. */
  reused(nonce: string): boolean {
    const t = this.now();
    for (const [n, at] of this.seen) if (t - at > this.ttlMs) this.seen.delete(n);
    if (this.seen.has(nonce)) return true;
    this.seen.set(nonce, t);
    return false;
  }
}

export function verifyVobizSignature(
  headers: Headers,
  baseUrl: string,
  token: string,
  nonces?: NonceCache,
): SignatureCheck {
  const v3 = headers.get("x-vobiz-signature-v3");
  const n3 = headers.get("x-vobiz-signature-v3-nonce");
  const v2 = headers.get("x-vobiz-signature-v2");
  const n2 = headers.get("x-vobiz-signature-v2-nonce");
  let nonce: string;
  if (v3 && n3) {
    if (!safeEqual(v3, signV3(token, baseUrl, n3))) return { ok: false, present: true, reason: "V3 signature mismatch" };
    nonce = n3;
  } else if (v2 && n2) {
    if (!safeEqual(v2, signV2(token, baseUrl, n2))) return { ok: false, present: true, reason: "V2 signature mismatch" };
    nonce = n2;
  } else {
    return { ok: false, present: false, reason: "no X-Vobiz-Signature-V3/V2 headers" };
  }
  if (nonces?.reused(nonce)) return { ok: false, present: true, reason: "reused nonce (replay)" };
  return { ok: true, present: true };
}
