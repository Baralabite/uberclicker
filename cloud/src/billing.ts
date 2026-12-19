import Stripe from "stripe";
import type { Env } from "./index";

export type Billing = { customer_id: string | null; status: string; pro_until: number; trial_used: number };
export const stripe = (env: Env) => new Stripe(env.STRIPE_SECRET_KEY, { httpClient: Stripe.createFetchHttpClient() });
export async function getBilling(env: Env, user: string): Promise<Billing | null> {
  return env.DB.prepare("SELECT * FROM billing WHERE user_id = ?").bind(user).first<Billing>();
}
export async function syncBilling(env: Env, customer: string) {
  const row = await env.DB.prepare("SELECT user_id FROM billing WHERE customer_id = ?").bind(customer).first<{ user_id: string }>();
  if (!row) return;
  // Retrieve current Stripe state: late or repeated events must not restore an old entitlement.
  const capacities = new Map<number, number>();
  let trialUsed = false, status: Stripe.Subscription.Status | "free" = "free";
  for await (const sub of stripe(env).subscriptions.list({ customer, status: "all", limit: 100 })) {
    const items = sub.items.data.filter(i => i.price.id === env.STRIPE_YEARLY_PRICE || i.price.id === env.STRIPE_MONTHLY_PRICE);
    if (!items.length) continue;
    // A completed subscription permanently replaces the free account trial.
    trialUsed ||= sub.trial_start != null || !["incomplete", "incomplete_expired"].includes(sub.status);
    const valid = sub.status === "active" || sub.status === "trialing";
    if (status === "free" || status === "canceled" || status === "incomplete_expired" || (valid && status !== "active")) status = sub.status;
    if (!valid) continue;
    for (const item of items) {
      const until = (sub.status === "trialing" ? sub.trial_end ?? 0 : item.current_period_end) * 1000;
      if (until > Date.now() && (item.quantity ?? 1) > 0) capacities.set(until, (capacities.get(until) ?? 0) + (item.quantity ?? 1));
    }
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM channel_capacity WHERE user_id = ?").bind(row.user_id),
    ...Array.from(capacities, ([until, quantity]) => env.DB.prepare("INSERT INTO channel_capacity VALUES (?, ?, ?)").bind(row.user_id, until, quantity)),
    env.DB.prepare("UPDATE billing SET status = ?, pro_until = ?, trial_used = MAX(trial_used, ?) WHERE user_id = ?")
      .bind(status, Math.max(0, ...capacities.keys()), trialUsed ? 1 : 0, row.user_id),
  ]);
  await refreshChannels(env, row.user_id);
}

async function refreshChannels(env: Env, user: string) {
  const rooms = await env.DB.prepare("SELECT id FROM rooms WHERE user_id = ? AND revoked = 0").bind(user).all<{ id: string }>();
  await Promise.all(rooms.results.map(r => env.ROOMS.get(env.ROOMS.idFromName(r.id)).refreshEntitlement(r.id)));
}

export async function checkout(env: Env, user: { id: string; email: string }, interval: string, desktop = false) {
  if (interval !== "year") throw new Error("Only yearly billing is available: AUD $25/year per channel");
  const returnUrl = `${env.APP_ORIGIN}/${desktop ? "desktop-billing" : "#account"}`;
  const successUrl = desktop ? returnUrl : `${env.APP_ORIGIN}/?checkout=success#account`;
  const api = stripe(env), price = env.STRIPE_YEARLY_PRICE;
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET || !price) throw new Error("Subscriptions are not available yet");
  await env.DB.prepare("INSERT OR IGNORE INTO billing (user_id) VALUES (?)").bind(user.id).run();
  let billing = (await getBilling(env, user.id))!;
  if (!billing.customer_id) {
    const customer = await api.customers.create({ email: user.email, metadata: { uberclicker_user: user.id } }, { idempotencyKey: `uberclicker-customer-${user.id}` });
    await env.DB.prepare("UPDATE billing SET customer_id = ? WHERE user_id = ?").bind(customer.id, user.id).run();
    billing = (await getBilling(env, user.id))!;
  }
  await syncBilling(env, billing.customer_id!);
  billing = (await getBilling(env, user.id))!;
  if (!["free", "canceled", "incomplete_expired"].includes(billing.status)) {
    return (await api.billingPortal.sessions.create({ customer: billing.customer_id!, return_url: returnUrl })).url;
  }
  let pending: Stripe.Checkout.Session | undefined, replaced = "new";
  for await (const session of api.checkout.sessions.list({ customer: billing.customer_id!, status: "open", limit: 100 })) {
    const metadata = session.metadata;
    const savedInterval = metadata?.clikka_interval ?? metadata?.uberclicker_interval;
    const savedUser = metadata?.clikka_user ?? metadata?.uberclicker_user;
    const savedDesktop = metadata?.clikka_desktop ?? metadata?.uberclicker_desktop;
    if (!savedInterval) continue;
    if (!pending && session.url && metadata?.clikka_paid === "true" && savedUser === user.id && savedInterval === interval && (savedDesktop === "true") === desktop && session.success_url === successUrl) pending = session;
    else { await api.checkout.sessions.expire(session.id); replaced = session.id; }
  }
  if (pending) return pending.url;
  const session = await api.checkout.sessions.create({
    customer: billing.customer_id!, mode: "subscription", line_items: [{ price, quantity: 1, adjustable_quantity: { enabled: true, minimum: 1, maximum: 20 } }],
    success_url: successUrl, cancel_url: returnUrl,
    client_reference_id: user.id, metadata: { clikka_user: user.id, clikka_interval: interval, clikka_desktop: String(desktop), clikka_paid: "true" }, payment_method_collection: "always",
    subscription_data: { metadata: { clikka_user: user.id } },
    expires_at: Math.floor(Date.now() / 1000) + 1800,
  }, { idempotencyKey: `clikka-paid-checkout-${new URL(env.APP_ORIGIN).host}-${user.id}-${interval}-${desktop}-${replaced}-${Math.floor(Date.now() / 1800000)}` });
  return session.url;
}
export async function revokeDestination(env: Env, user: string, room: string) {
  const owned = await env.DB.prepare("SELECT id FROM rooms WHERE id = ? AND user_id = ?").bind(room, user).first();
  if (!owned) throw new Error("Channel not found");
  await env.DB.prepare("UPDATE rooms SET revoked = 1 WHERE id = ?").bind(room).run();
  await env.ROOMS.get(env.ROOMS.idFromName(room)).refreshEntitlement(room);
  await refreshChannels(env, user);
}
export async function webhook(request: Request, env: Env) {
  if (!env.STRIPE_WEBHOOK_SECRET) return new Response("Billing unavailable", { status: 503 });
  let event: Stripe.Event;
  try { event = await stripe(env).webhooks.constructEventAsync(await request.text(), request.headers.get("stripe-signature") ?? "", env.STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider()); }
  catch { return new Response("Invalid signature", { status: 400 }); }
  if (event.type.startsWith("customer.subscription.") || event.type === "checkout.session.completed" || event.type.startsWith("invoice.")) {
    const customer = (event.data.object as { customer?: string }).customer;
    if (typeof customer === "string") {
      const row = await env.DB.prepare("SELECT user_id FROM billing WHERE customer_id = ?").bind(customer).first<{ user_id: string }>();
      if (row) await env.BILLING.get(env.BILLING.idFromName(row.user_id)).sync(customer);
    }
  }
  return Response.json({ received: true });
}
