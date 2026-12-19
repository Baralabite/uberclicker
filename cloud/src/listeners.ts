import type { Env } from "./index";

// Separate capability from legacy clicker tokens: account listeners can only receive.
async function key(env: Env) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(env.BETTER_AUTH_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
const payload = (room: string, owner: string) => new TextEncoder().encode(`account-listener-v1:${room}:${owner}`);
export async function listenerToken(env: Env, room: string, owner: string): Promise<string> {
  const signature = await crypto.subtle.sign("HMAC", await key(env), payload(room, owner));
  return Array.from(new Uint8Array(signature), b => b.toString(16).padStart(2, "0")).join("");
}
export async function validListener(env: Env, room: string, token: string): Promise<boolean> {
  if (!/^[a-f0-9]{32}$/.test(room) || !/^[a-f0-9]{64}$/.test(token)) return false;
  const owner = await env.DB.prepare("SELECT user_id FROM rooms WHERE id = ? AND revoked = 0").bind(room).first<{ user_id: string }>();
  if (!owner?.user_id) return false;
  return crypto.subtle.verify("HMAC", await key(env), Uint8Array.from(token.match(/../g)!, b => parseInt(b, 16)), payload(room, owner.user_id));
}
