import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PostgresSiteTermsReceiptStore } from '../../api/legal/postgres_site_terms_receipts';
import { createSiteTermsReceiptService, releaseFingerprint, type SiteTermsOwner } from '../../api/legal/site_terms_receipts';
import { acceptanceRequest, TERMS_PRESENTATION_VERSION, type PublishedSiteTerms, type SiteTermsStatus } from '../../shared/legal/site_terms';

const account: SiteTermsOwner = { kind: 'account', id: '12345678-0000-4000-8000-000000000001' };
const guest: SiteTermsOwner = { kind: 'guest', id: 'synthetic_guest_token_'.padEnd(43, 'A') };
const release: PublishedSiteTerms = {
  state: 'published', releaseId: 'synthetic-release-2026-1',
  terms: { version: 'synthetic-terms-1', sha256: 'a'.repeat(64), href: '/legal/archive/synthetic-terms-1' },
  privacyNotice: { version: 'synthetic-notice-1', sha256: 'b'.repeat(64), href: '/legal/archive/synthetic-notice-1' },
  presentationVersion: TERMS_PRESENTATION_VERSION,
};
const updated: PublishedSiteTerms = {
  ...release, releaseId: 'synthetic-release-2026-2',
  terms: { version: 'synthetic-terms-2', sha256: 'c'.repeat(64), href: '/legal/archive/synthetic-terms-2' },
};
const req = (s: SiteTermsStatus) => {
  if (s.state !== 'required') throw new Error('Expected required');
  return acceptanceRequest(s);
};

let pg: PGlite;
let current: unknown = null;
let store: PostgresSiteTermsReceiptStore;
let service: ReturnType<typeof createSiteTermsReceiptService>;
const secret = Buffer.alloc(32, 17);
async function rows(query: string, params?: readonly unknown[]) {
  return (await pg.query<Record<string, unknown>>(query, params as unknown[])).rows;
}
function makeStore() {
  return new PostgresSiteTermsReceiptStore({
    unsafe: rows,
    begin: (fn) => pg.transaction((tx) => fn({
      unsafe: async (q, p) => (await tx.query<Record<string, unknown>>(q, p as unknown[])).rows,
    })),
  });
}
const makeService = (adapter = store) => createSiteTermsReceiptService({
  store: adapter, secret, getApprovedRelease: () => current,
  // Challenge clock only; durable acceptance uses database time.
  now: () => Date.parse('2026-01-01T00:00:00Z'),
});
async function register(r: PublishedSiteTerms, activateNow = true) {
  for (const doc of [r.terms, r.privacyNotice]) {
    await rows('INSERT INTO site_terms_private.documents(version,sha256) VALUES($1,$2) ON CONFLICT DO NOTHING', [doc.version, doc.sha256]);
  }
  await rows(`
    INSERT INTO site_terms_private.approved_releases(fingerprint,release_id,terms_version,privacy_version,presentation_version)
    VALUES($1,$2,$3,$4,$5)
  `, [releaseFingerprint(r), r.releaseId, r.terms.version, r.privacyNotice.version, r.presentationVersion]);
  if (activateNow) await activate(releaseFingerprint(r));
}
async function activate(fingerprint: string) {
  await rows('INSERT INTO site_terms_private.active_release(singleton,fingerprint) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET fingerprint=excluded.fingerprint', [fingerprint]);
}
async function count() {
  return (await rows('SELECT COUNT(*)::int AS n FROM site_terms_private.receipts'))[0].n;
}

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
  const migration = fs.readFileSync(path.resolve(__dirname, '../../scripts/migrations/legal/001_site_terms_receipts_draft.sql'), 'utf8');
  await pg.exec(migration);
  await pg.exec(migration);
  store = makeStore();
  service = makeService();
});
afterAll(async () => pg.close());

test('draft migration registers nothing; even a schema-valid unregistered manifest cannot present or grant acceptance', async () => {
  expect((await rows('SELECT COUNT(*)::int AS n FROM site_terms_private.approved_releases'))[0].n).toBe(0);
  expect((await rows('SELECT COUNT(*)::int AS n FROM site_terms_private.active_release'))[0].n).toBe(0);
  expect(await service.status(account)).toEqual({ state: 'not_available' });
  current = { ...release, state: 'draft' };
  expect(await service.status(account)).toEqual({ state: 'not_available' });
  current = release;
  await expect(service.status(account)).rejects.toThrow(/storage unavailable or release not approved/);
  await expect(store.find('d'.repeat(64), releaseFingerprint(release))).rejects.toThrow(/release not approved/);
  await expect(store.insertIfAbsent({
    ownerKey: 'd'.repeat(64), releaseFingerprint: releaseFingerprint(release), release,
    acceptedAt: '2026-01-01T00:00:00.000Z', method: 'affirmative_checkbox_submit',
  })).rejects.toThrow(/release not approved/);
  expect(await count()).toBe(0);
  await register(release, false);
  await expect(service.status(account)).rejects.toThrow(/release not approved/);
  await activate(releaseFingerprint(release));
});

test('two service instances submit concurrently and replay the same original DB timestamp; no GET receipt or raw identity', async () => {
  expect((await service.status(account)).state).toBe('required');
  expect(await count()).toBe(0);
  const other = makeService(makeStore());
  const form = req(await service.status(account));
  const form2 = req(await other.status(account));
  const [a, b] = await Promise.all([service.accept(account, form), other.accept(account, form2)]);
  expect(a).toEqual(b);
  expect(a.ok).toBe(true);
  expect(await count()).toBe(1);
  if (!a.ok) throw new Error('Expected acceptance');
  expect(a.status.acceptedAt).not.toBe('2026-01-01T00:00:00.000Z');
  expect(await makeService(makeStore()).status(account)).toEqual(a.status);
  expect(await other.accept(account, form)).toEqual(a);
  const saved = await rows('SELECT * FROM site_terms_private.receipts');
  expect(saved[0]).toMatchObject({
    owner_key: expect.stringMatching(/^[0-9a-f]{64}$/), release_fingerprint: releaseFingerprint(release),
    method: 'affirmative_checkbox_submit',
  });
  expect(Object.keys(saved[0]).sort()).toEqual(['owner_key','release_fingerprint','accepted_at','method'].sort());
  expect(JSON.stringify(saved)).not.toContain(account.id);
  expect(JSON.stringify(saved)).not.toContain(form.challenge);
  expect(JSON.stringify(a)).not.toContain(saved[0].owner_key);
});

test('guest submit is not an account submit and cannot transfer acceptance; receipt stores no token', async () => {
  const form = req(await service.status(guest));
  expect(await service.accept(account, form)).toEqual({ ok: false, code: 'CHALLENGE_INVALID' });
  expect(await count()).toBe(1);
  expect((await service.accept(guest, form)).ok).toBe(true);
  const otherAccount: SiteTermsOwner = { kind: 'account', id: '12345678-0000-4000-8000-000000000002' };
  expect((await service.status(otherAccount)).state).toBe('required');
  expect(await service.accept(otherAccount, form)).toEqual({ ok: false, code: 'CHALLENGE_INVALID' });
  expect(await count()).toBe(2);
  expect(JSON.stringify(await rows('SELECT * FROM site_terms_private.receipts'))).not.toContain(guest.id);
});

test('changed bytes cannot reuse an archived version, old acceptance cannot approve a new release, and invalid inputs fail closed', async () => {
  const previous = await service.status(account);
  expect(previous.state).toBe('accepted');
  const originalForm = req(await service.status({ kind: 'account', id: '12345678-0000-4000-8000-000000000003' }));
  const changed = { ...release, terms: { ...release.terms, sha256: 'f'.repeat(64) } };
  current = changed;
  await expect(service.status(account)).rejects.toThrow(/release not approved/);
  expect(await service.accept(account, originalForm)).toEqual({ ok: false, code: 'RELEASE_CHANGED' });
  await expect(rows('UPDATE site_terms_private.documents SET sha256=$1 WHERE version=$2', [changed.terms.sha256, release.terms.version])).rejects.toThrow();
  await expect(rows('INSERT INTO site_terms_private.documents(version,sha256) VALUES($1,$2)', [release.terms.version, changed.terms.sha256])).rejects.toThrow();
  await expect(rows('INSERT INTO site_terms_private.documents(version,sha256) VALUES($1,$2)', ['terms-DRAFT-1', 'a'.repeat(64)])).rejects.toThrow();
  expect(await count()).toBe(2);
  await register(updated);
  current = updated;
  expect(await service.accept(account, originalForm)).toEqual({ ok: false, code: 'RELEASE_CHANGED' });
  expect((await service.status(account)).state).toBe('required');
  expect((await service.accept(account, req(await service.status(account)))).ok).toBe(true);
  expect(await count()).toBe(3);
  // A stale worker still carrying the prior manifest cannot accept or report
  // the prior receipt as current. Historic immutable receipt is retained.
  current = release;
  await expect(service.status(account)).rejects.toThrow(/release not approved/);
  expect(await count()).toBe(3);
  expect((await rows('SELECT COUNT(*)::int AS n FROM site_terms_private.receipts WHERE release_fingerprint=$1', [releaseFingerprint(release)]))[0].n).toBe(2);
  await expect(service.accept({ kind: 'account', id: '12345678-0000-4000-8000-000000000003' }, originalForm)).rejects.toThrow(/release not approved/);
  current = updated;
  await expect(store.insertIfAbsent({
    ownerKey: 'd'.repeat(64), releaseFingerprint: releaseFingerprint(release), release: updated,
    acceptedAt: '2026-01-01T00:00:00.000Z', method: 'affirmative_checkbox_submit',
  })).rejects.toThrow(/release not approved/);
  await expect(store.find("a' OR 1=1 --", releaseFingerprint(release))).rejects.toThrow(/release not approved/);
});

test('browser roles have no schema or direct data privileges; existing receipts and manifests cannot be mutated', async () => {
  for (const role of ['anon','authenticated','service_role']) {
    await pg.exec(`SET ROLE ${role}`);
    try {
      await expect(rows('SELECT * FROM site_terms_private.receipts')).rejects.toThrow(/permission denied/);
      await expect(rows('DELETE FROM site_terms_private.active_release')).rejects.toThrow(/permission denied/);
      await expect(rows("INSERT INTO site_terms_private.receipts(owner_key,release_fingerprint) VALUES(repeat('a',64),repeat('b',64))")).rejects.toThrow(/permission denied/);
      await expect(service.status(account)).rejects.toThrow(/storage unavailable or release not approved/);
    } finally {
      await pg.exec('RESET ROLE');
    }
  }
  await expect(rows("UPDATE site_terms_private.receipts SET accepted_at=now()")).rejects.toThrow(/append-only/);
  await expect(rows('DELETE FROM site_terms_private.receipts')).rejects.toThrow(/append-only/);
  await expect(rows('DELETE FROM site_terms_private.approved_releases')).rejects.toThrow(/append-only/);
  expect(await count()).toBe(3);
});

test('missing database, malformed registered fingerprint and future approval do not return an accepted receipt', async () => {
  const broken = new PostgresSiteTermsReceiptStore({
    unsafe: async () => { throw new Error('private internal DSN'); },
    begin: async () => { throw new Error('private internal DSN'); },
  });
  await expect(makeService(broken).status(account)).rejects.toThrow('Site terms receipt storage unavailable or release not approved');
  const another: SiteTermsOwner = { kind: 'account', id: '12345678-0000-4000-8000-000000000004' };
  const form = req(await service.status(another));
  await expect(makeService(broken).accept(another, form)).rejects.toThrow('Site terms receipt storage unavailable or release not approved');
  const future: PublishedSiteTerms = { ...release, releaseId: 'synthetic-future' };
  await rows(`
    INSERT INTO site_terms_private.approved_releases(fingerprint,release_id,terms_version,privacy_version,presentation_version,approved_at)
    VALUES($1,$2,$3,$4,$5,now()+interval '1 year')
  `, [releaseFingerprint(future),future.releaseId,future.terms.version,future.privacyNotice.version,future.presentationVersion]);
  await activate(releaseFingerprint(future));
  current = future;
  await expect(service.status(account)).rejects.toThrow(/release not approved/);
  // Misregistered fingerprint: valid syntax but does not match immutable metadata.
  const mismatch = 'f'.repeat(64);
  await rows(`
    INSERT INTO site_terms_private.approved_releases(fingerprint,release_id,terms_version,privacy_version,presentation_version)
    VALUES($1,$2,$3,$4,$5)
  `, [mismatch,'synthetic-wrong-fingerprint',release.terms.version,release.privacyNotice.version,release.presentationVersion]);
  await activate(mismatch);
  await expect(store.find('a'.repeat(64), mismatch)).rejects.toThrow(/release not approved/);
  expect(await count()).toBe(3);
});
