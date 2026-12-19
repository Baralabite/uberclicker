import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { checkout, revokeDestination, syncBilling } from '../src/billing.ts';

function database() {
  const sql = new DatabaseSync(':memory:');
  const capacityMigration = '0005_channel_capacity.sql';
  for (const path of readdirSync('migrations').sort().filter(p => p < capacityMigration)) sql.exec(readFileSync('migrations/' + path, 'utf8'));
  sql.exec("INSERT INTO user VALUES ('owner','Name','owner@example.com',1,NULL,0,0); INSERT INTO billing (user_id, customer_id) VALUES ('owner','cus_owner')");
  const migrate = () => {
    for (const path of readdirSync('migrations').sort().filter(p => p >= capacityMigration)) sql.exec(readFileSync('migrations/' + path, 'utf8'));
  };
  const DB = {
    prepare(query) {
      return { bind(...args) {
        const stmt = sql.prepare(query);
        return { first: () => stmt.get(...args), all: () => ({ results: stmt.all(...args) }), run: () => stmt.run(...args) };
      }};
    },
    batch: stmts => stmts.map(s => s.run()),
  };
  return { sql, DB, migrate };
}

test('checkout rejects monthly billing before contacting Stripe or the database', async () => {
  for (const interval of ['month', '', 'week']) {
    await assert.rejects(checkout({}, { id: 'owner' }, interval), /Only yearly billing/);
  }
});

test('annual checkout charges the chosen quantity and replaces obsolete trial checkout sessions', async () => {
  const { DB, sql, migrate } = database(); migrate();
  sql.prepare('UPDATE user SET createdAt = ?').run(Date.now());
  const originalFetch = globalThis.fetch, requests = [];
  const env = {
    STRIPE_SECRET_KEY: 'sk_test_local', STRIPE_WEBHOOK_SECRET: 'whsec_local', STRIPE_YEARLY_PRICE: 'price_year',
    APP_ORIGIN: 'https://app.clikka.org', DB,
  };
  let desktop = false, paidSession = false;
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname, method = init?.method ?? 'GET';
    const body = new URLSearchParams(init?.body);
    requests.push({ path, method, body });
    let response;
    if (path === '/v1/subscriptions') response = { object: 'list', data: [], has_more: false };
    else if (path === '/v1/checkout/sessions' && method === 'GET') response = { object: 'list', has_more: false, data: [
      { id: 'cs_month', metadata: { uberclicker_room: 'legacy', uberclicker_interval: 'month' } },
      { id: 'cs_old', url: 'https://checkout.stripe.com/pending', success_url: desktop ? 'https://app.clikka.org/desktop-billing' : 'https://app.clikka.org/?checkout=success#account', metadata: { clikka_user: 'owner', clikka_interval: 'year', clikka_desktop: String(desktop), ...(paidSession ? { clikka_paid: 'true' } : {}) } },
    ] };
    else if (path.endsWith('/expire')) response = { id: path.split('/')[4], status: 'expired' };
    else if (path === '/v1/checkout/sessions' && method === 'POST') response = { id: 'cs_year', url: 'https://checkout.stripe.com/year' };
    else throw Error('Unexpected Stripe request ' + path);
    return Response.json(response);
  };
  try {
    for (desktop of [false, true]) for (const trialUsed of [0, 1]) {
      sql.prepare('UPDATE billing SET trial_used=?').run(trialUsed);
      assert.equal(await checkout(env, { id: 'owner', email: 'owner@example.com' }, 'year', desktop), 'https://checkout.stripe.com/year');
      const body = requests.at(-1).body;
      assert.equal(body.get('success_url'), desktop ? 'https://app.clikka.org/desktop-billing' : 'https://app.clikka.org/?checkout=success#account');
      assert.equal(body.get('metadata[clikka_desktop]'), String(desktop));
      assert.equal(body.get('line_items[0][price]'), 'price_year');
      assert.equal(body.get('line_items[0][adjustable_quantity][enabled]'), 'true');
      assert.equal(body.get('subscription_data[metadata][clikka_user]'), 'owner');
      assert.equal(body.has('subscription_data[metadata][clikka_room]'), false);
      assert.equal(body.get('payment_method_collection'), 'always');
      assert.equal(body.has('subscription_data[trial_end]'), false);
      assert.equal(body.has('subscription_data[trial_period_days]'), false);
      assert.equal(body.get('metadata[clikka_paid]'), 'true');
      assert.equal(sql.prepare('SELECT COUNT(*) AS slots FROM account_trial WHERE user_id = ?').get('owner').slots, trialUsed ? 0 : 1);
      assert.equal(requests.at(-3).path, '/v1/checkout/sessions/cs_month/expire');
      assert.equal(requests.at(-2).path, '/v1/checkout/sessions/cs_old/expire');
    }
    paidSession = true;
    assert.equal(await checkout(env, { id: 'owner', email: 'owner@example.com' }, 'year', desktop), 'https://checkout.stripe.com/pending');
    assert.equal(requests.at(-1).path, '/v1/checkout/sessions/cs_month/expire');
  } finally { globalThis.fetch = originalFetch; sql.close(); }
});

test('account trial expires 30 days after creation and a completed purchase permanently replaces it', async () => {
  const { sql, DB, migrate } = database();
  const created = Date.now() - 5000, expiry = created + 30 * 86400000;
  sql.prepare('UPDATE user SET createdAt = ?').run(created);
  sql.exec("INSERT INTO rooms (id,user_id,name,created_at) VALUES ('a','owner','First',1),('b','owner','Second',2),('c','owner','Third',3)");
  migrate();
  const capacity = (now = Date.now()) => sql.prepare('SELECT COALESCE(SUM(quantity),0) AS quantity FROM effective_channel_capacity WHERE user_id = ? AND until_ms > ?').get('owner', now).quantity;
  const access = () => sql.prepare('SELECT pro_until FROM channel_access ORDER BY id').all().map(r => r.pro_until);
  assert.equal(capacity(expiry - 1), 1);
  assert.equal(capacity(expiry), 0);
  assert.deepEqual(access(), [expiry, 0, 0]);
  const refreshed = [];
  const env = { DB, STRIPE_SECRET_KEY: 'sk_test_local', STRIPE_YEARLY_PRICE: 'year', ROOMS: { idFromName: id => id, get: id => ({ refreshEntitlement: () => refreshed.push(id) }) } };
  const end = Math.floor(expiry / 1000) + 3600;
  const subscription = { status: 'incomplete', items: { data: [{ price: { id: 'year' }, quantity: 1, current_period_end: end }] } };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ object: 'list', data: [subscription], has_more: false });
  try {
    await syncBilling(env, 'cus_owner');
    assert.equal(capacity(), 1);
    assert.deepEqual(access(), [expiry, 0, 0]);
    subscription.status = 'active';
    await syncBilling(env, 'cus_owner');
    assert.equal(capacity(), 1);
    assert.deepEqual(access(), [end * 1000, 0, 0]);
    assert.equal(sql.prepare('SELECT trial_used FROM billing').get().trial_used, 1);
    subscription.items.data[0].quantity = 3;
    await syncBilling(env, 'cus_owner');
    assert.equal(capacity(), 3);
    assert.deepEqual(access(), [end * 1000, end * 1000, end * 1000]);
    subscription.status = 'canceled';
    await syncBilling(env, 'cus_owner');
    assert.equal(capacity(), 0);
    assert.deepEqual(access(), [0, 0, 0]);
    assert.deepEqual(refreshed.slice(-3).sort(), ['a','b','c']);
  } finally { globalThis.fetch = originalFetch; sql.close(); }
});

test('migration, quantity changes, independent expiries and revocation allocate slots by channel age', async () => {
  const { sql, DB, migrate } = database();
  const end = Math.floor(Date.now()/1000) + 3600;
  sql.prepare('UPDATE user SET createdAt = ?').run(Date.now());
  sql.exec(`INSERT INTO rooms (id,user_id,name,created_at,status,pro_until,trial_used)
    VALUES ('a','owner','Oldest',1,'free',0,0),('b','owner','Second',2,'free',0,0),('c','owner','Third',2,'trialing',${end * 1000},1)`);
  migrate();
  const access = () => sql.prepare('SELECT pro_until FROM channel_access ORDER BY id').all().map(r => r.pro_until);
  assert.deepEqual(access(), [end * 1000, 0, 0]);
  assert.equal(sql.prepare('SELECT trial_used FROM billing').get().trial_used, 1);
  const refreshed = [];
  const env = { DB, STRIPE_SECRET_KEY: 'sk_test_local', STRIPE_MONTHLY_PRICE: 'month', STRIPE_YEARLY_PRICE: 'year',
    ROOMS: { idFromName: id => id, get: id => ({ refreshEntitlement: () => refreshed.push(id) }) } };
  const item = (price, quantity, until) => ({ price: {id: price}, quantity, current_period_end: until });
  const annual = { status: 'active', items: { data: [item('year', 2, end+3600)] } };
  const legacy = { status: 'trialing', trial_start: end-3600, trial_end: end, metadata: { clikka_room: 'c' }, items: { data: [item('month', 1, end)] } };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(init.method, 'GET');
    assert.equal(new URL(String(url)).pathname, '/v1/subscriptions');
    return Response.json({ object: 'list', data: [annual, legacy], has_more: false });
  };
  try {
    await syncBilling(env, 'cus_owner');
    assert.deepEqual(access(), [(end+3600)*1000, (end+3600)*1000, end*1000]);
    annual.items.data[0].quantity = 1;
    await syncBilling(env, 'cus_owner');
    assert.deepEqual(access(), [(end+3600)*1000, end*1000, 0]);
    legacy.status = 'past_due';
    await syncBilling(env, 'cus_owner');
    assert.deepEqual(access(), [(end+3600)*1000, 0, 0]);
    assert.deepEqual(refreshed.slice(-3).sort(), ['a','b','c']);
    await revokeDestination(env, 'owner', 'a');
    assert.deepEqual(access(), [(end+3600)*1000, 0]);
    annual.status = 'canceled';
    await syncBilling(env, 'cus_owner');
    assert.deepEqual(access(), [0, 0]);
  } finally { globalThis.fetch = originalFetch; sql.close(); }
});

test('existing recently created accounts keep their signup trial unless they had a subscription', () => {
  const { sql, migrate } = database();
  try {
    const created = Date.now() - 14 * 86400000;
    sql.prepare('UPDATE user SET createdAt = ?').run(created);
    sql.prepare("INSERT INTO user VALUES ('canceled','Canceled','canceled@example.com',1,NULL,?,?)").run(created, created);
    sql.exec("INSERT INTO billing (user_id, status) VALUES ('canceled', 'canceled')");
    migrate();
    assert.deepEqual(sql.prepare('SELECT user_id, until_ms FROM account_trial').all().map(row => ({ ...row })), [{ user_id: 'owner', until_ms: created + 30 * 86400000 }]);
    assert.equal(sql.prepare("SELECT trial_used FROM billing WHERE user_id = 'canceled'").get().trial_used, 1);
  } finally { sql.close(); }
});
