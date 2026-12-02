import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const relayTicketLifetime = 12 * 60 * 60;
export const relayCookiePath = "/api/streamProxy";

export function createRelayKey() {
  const id = randomBytes(12).toString("base64url");
  return { id, key: randomBytes(32).toString("base64url") };
}

export function relayCookieName(id: string | null) {
  return id && /^[A-Za-z0-9_-]{16}$/.test(id) ? `nuvio_relay_${id}` : null;
}

export function sealRelaySource(source: string, key: string, now = Date.now()) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "base64url"), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ source, expires: now + relayTicketLifetime * 1000 })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

export function openRelaySource(ticket: string, key: string, now = Date.now()): string | null {
  if (ticket.length > 24_000 || !/^[A-Za-z0-9_-]+$/.test(ticket)) return null;
  try {
    const data = Buffer.from(ticket, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "base64url"), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    const payload: unknown = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
    if (!payload || typeof payload !== "object" || !("source" in payload) || !("expires" in payload) ||
      typeof payload.source !== "string" || typeof payload.expires !== "number" || payload.expires <= now) return null;
    return payload.source;
  } catch {
    return null;
  }
}
