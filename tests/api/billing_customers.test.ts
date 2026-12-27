/** The real billing HTTP handler with local PostgreSQL and synthetic profiles. */
import { createBillingHandler } from '../../api/billing';
import { ALL_BILLING, createBillingDb, type BillingDb } from './helpers/billing_db';

let db: BillingDb;
const user = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const admin = user(5), buyer = user(1), noPurchase = user(2), noCost = user(3), literal = user(4);
const getApi = jest.fn(() => { throw new Error('never contact Paddle'); });
const handler = createBillingHandler({
  sql: () => db.sql,
  verifyUser: async (req) => (req.headers['x-test-user'] as string) || null,
  config: () => { throw new Error('Paddle intentionally unavailable'); },
  api: getApi,
});

async function call(actor: string | null, query: Record<string, unknown> = {}, method = 'GET') {
  const res: any = { statusCode: 200, headers: {} };
  res.setHeader = (k: string, v: unknown) => { res.headers[k.toLowerCase()] = v; };
  res.status = (status: number) => { res.statusCode = status; return res; };
  res.json = (body: unknown) => { res.body = body; return res; };
  await handler({ method, url: '/api/billing/admin/customers', query, headers: { 'x-test-user': actor } } as any, res);
  return res;
}

beforeAll(async () => {
  db = await createBillingDb(ALL_BILLING);
  for (const [id, email] of [[buyer, 'Buyer@test.invalid'], [noPurchase, 'new@test.invalid'], [noCost, 'cost@test.invalid'], [literal, 'percent%_literal@test.invalid'], [admin, 'developer@test.invalid']]) {
    await db.pg.query('INSERT INTO auth.users(id,email) VALUES($1,$2)', [id, email]);
  }
  await db.pg.query("UPDATE profiles SET role='developer', billing_exempt=true WHERE id=$1", [admin]);
  await db.pg.query('INSERT INTO credit_accounts(user_id,balance,reserved) VALUES($1,50,5)', [buyer]);
  await db.pg.query("INSERT INTO credit_lots(user_id,source_class,credits_granted,credits_consumed,credits_reserved) VALUES($1,'purchased',40,10,5),($1,'internal',25,0,0)", [buyer]);
  // A closed lot is never spendable, even if its accounting fields still have a residual.
  await db.pg.query("INSERT INTO credit_lots(user_id,source_class,credits_granted,state) VALUES($1,'purchased',9,'revoked')", [buyer]);
  await db.pg.query(`
    INSERT INTO payments(user_id,environment,package_id,package_version,credits_purchased,paddle_price_id,currency,amount_total,refunded_amount,checkout_state,terms)
    VALUES ($1,'production','credits_small',1,10,'pri_mock','ILS',1000,100,'completed','{}'),
           ($1,'production','credits_small',1,10,'pri_mock','ILS',2000,200,'completed','{}'),
           ($1,'production','credits_small',1,10,'pri_mock','USD',500,0,'completed','{}'),
           ($1,'sandbox','credits_small',1,10,'pri_mock','ILS',777,0,'completed','{}'),
           ($1,'production','credits_small',1,10,'pri_mock','ILS',null,0,'completed','{}'),
           ($1,'production','credits_small',1,10,'pri_mock','ILS',99999,0,'checkout_created','{}')`, [buyer]);
  await db.pg.query(`
    INSERT INTO ai_operations(operation_id,user_id,endpoint,funding,credits,state,provider_cost_usd,finalized_at)
    VALUES ('one',$1,'conversation','credits',1,'delivered',0.012345,now()),
           ('two',$1,'conversation','credits',1,'delivered',0.023456,now()),
           ('three',$1,'conversation','credits',1,'delivered',null,now()),
           ('released',$1,'conversation','credits',1,'released',null,now()),
           ('zero',$2,'conversation','credits',1,'delivered',0,now())`, [buyer, noCost]);
});
afterAll(async () => { await db.pg.close(); });

test('authorization is enforced for every request and directory is never cached', async () => {
  expect((await call(null)).statusCode).toBe(401);
  expect((await call(buyer)).statusCode).toBe(403);
  const allowed = await call(admin);
  expect(allowed.statusCode).toBe(200);
  expect(allowed.headers['cache-control']).toBe('no-store');
  expect(getApi).not.toHaveBeenCalled();
  expect((await call(admin, {}, 'POST')).statusCode).toBe(404);
  await db.pg.query("UPDATE profiles SET role='user' WHERE id=$1", [admin]);
  try { expect((await call(admin)).statusCode).toBe(403); }
  finally { await db.pg.query("UPDATE profiles SET role='developer' WHERE id=$1", [admin]); }
});

test('keyset pagination returns every registered profile exactly once including no-purchase accounts', async () => {
  const first = await call(admin, { limit: '2' });
  expect(first.body.customers.map((c: any) => c.id)).toEqual([buyer, noPurchase]);
  expect(first.body.next_cursor).toBe(noPurchase);
  expect(first.body.customers[1]).toMatchObject({
    balance: '0', reserved: '0', purchased_available: '0', payments_by_environment_currency: [],
    delivered_operations: 0, recorded_delivered_cost_usd: null, delivered_without_recorded_cost: 0,
  });
  const second = await call(admin, { limit: '2', after: first.body.next_cursor });
  expect(second.body.customers.map((c: any) => c.id)).toEqual([noCost, literal]);
  expect(second.body.next_cursor).toBe(literal);
  const third = await call(admin, { limit: '2', after: second.body.next_cursor });
  expect(third.body.customers).toEqual([expect.objectContaining({ id: admin, billing_exempt: true, role: 'developer' })]);
  expect(third.body.next_cursor).toBeNull();
  expect((await call(admin, { after: admin })).body).toEqual({ ok: true, customers: [], next_cursor: null });
});

test('aggregates independently without multiplying purchases by operations, preserves currencies and environments, and reports missing costs', async () => {
  const res = await call(admin, { search: 'buyer@TEST' });
  expect(res.body.customers).toHaveLength(1);
  const c = res.body.customers[0];
  expect(c).toMatchObject({
    id: buyer, balance: '50', reserved: '5', purchased_available: '25',
    delivered_operations: 3, operations_with_recorded_cost: 2, delivered_without_recorded_cost: 1,
    released_operations: 1, recorded_delivered_cost_usd: '0.035801',
    payments_by_environment_currency: [
      { environment: 'production', currency: 'ILS', purchases: 3, gross: '3000', refunded: '300', unknown_amounts: 1 },
      { environment: 'production', currency: 'USD', purchases: 1, gross: '500', refunded: '0', unknown_amounts: 0 },
      { environment: 'sandbox', currency: 'ILS', purchases: 1, gross: '777', refunded: '0', unknown_amounts: 0 },
    ],
  });
  expect(Object.keys(c).sort()).toEqual([
    'id','email','role','billing_exempt','payment_risk_state','created_at','balance','reserved','purchased_available',
    'payments_by_environment_currency','delivered_operations','operations_with_recorded_cost','delivered_without_recorded_cost',
    'released_operations','recorded_delivered_cost_usd','last_delivered_at',
  ].sort());
  expect((await call(admin, { search: 'cost@test' })).body.customers[0]).toMatchObject({
    recorded_delivered_cost_usd: '0.000000', operations_with_recorded_cost: 1, delivered_without_recorded_cost: 0,
  });
});

test('search is literal and parameterized; malformed cursor, arrays, and excessive bounds rejected', async () => {
  expect((await call(admin, { search: '%_' })).body.customers.map((c: any) => c.id)).toEqual([literal]);
  expect((await call(admin, { search: "' OR 1=1 --" })).body.customers).toEqual([]);
  expect((await call(admin, { search: buyer })).body.customers.map((c: any) => c.id)).toEqual([buyer]);
  for (const q of [{ limit: '0' }, { limit: '51' }, { limit: '1.5' }, { limit: ['1','2'] }, { search: ['a'] }, { search: 'a'.repeat(201) }, { after: 'x' }]) {
    expect((await call(admin, q)).statusCode).toBe(400);
  }
});
