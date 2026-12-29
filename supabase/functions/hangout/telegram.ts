export type Telegram = (method: string, body: Record<string, unknown>) => Promise<any>;

export class TelegramError extends Error {
  retryAfter: number;
  code: number;
  constructor(method: string, code: number, description: string, retryAfter = 0) {
    super(`${method}: ${code} ${description}`);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function telegram(token: string): Telegram {
  return async (method, body) => {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await res.json();
    if (!data.ok) throw new TelegramError(method, data.error_code, data.description, data.parameters?.retry_after);
    return data.result;
  };
}

const enc = new TextEncoder();
async function hmac(key: Uint8Array, text: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signInitData(fields: Record<string, string>, token: string): Promise<string> {
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  return hex(await hmac(await hmac(enc.encode("WebAppData"), token), check));
}

/** Returns the person Telegram says opened the page, or null if the data is forged or old. */
export async function verifyInitData(raw: string, token: string, now: Date): Promise<{ id: number; name: string } | null> {
  const fields = Object.fromEntries(new URLSearchParams(raw));
  const { hash, ...rest } = fields;
  if (!hash || !rest.user || !sameText(hash, await signInitData(rest, token))) return null;
  if (now.getTime() - Number(rest.auth_date) * 1000 > 24 * 3600_000) return null;
  const user = JSON.parse(rest.user);
  return { id: user.id, name: fullName(user) };
}

export function fullName(u: { first_name?: string; last_name?: string }): string {
  return [u.first_name, u.last_name].filter(Boolean).join(" ").slice(0, 60) || "Friend";
}
