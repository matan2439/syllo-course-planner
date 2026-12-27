import { createSiteTermsReceiptService, MemorySiteTermsReceiptStore, type SiteTermsOwner } from '../../api/legal/site_terms_receipts';
import { acceptanceRequest, TERMS_PRESENTATION_VERSION, type PublishedSiteTerms, type SiteTermsStatus } from '../../shared/legal/site_terms';

const GUEST: SiteTermsOwner = { kind: 'guest', id: 'guest_token_'.padEnd(43, 'G') };
const OTHER_GUEST: SiteTermsOwner = { kind: 'guest', id: 'guest_other_'.padEnd(43, 'H') };
const ACCOUNT: SiteTermsOwner = { kind: 'account', id: '00000000-0000-4000-8000-000000000001' };
const OTHER_ACCOUNT: SiteTermsOwner = { kind: 'account', id: '00000000-0000-4000-8000-000000000002' };
const syntheticRelease: PublishedSiteTerms = {
  state: 'published', releaseId: 'synthetic-site-release-1',
  terms: { version: 'synthetic-terms-1', sha256: 'a'.repeat(64), href: '/legal/archive/synthetic-terms-1' },
  privacyNotice: { version: 'synthetic-notice-1', sha256: 'b'.repeat(64), href: '/legal/archive/synthetic-notice-1' },
  presentationVersion: TERMS_PRESENTATION_VERSION,
};

const required = (status: SiteTermsStatus): Extract<SiteTermsStatus, { state: 'required' }> => {
  if (status.state !== 'required') throw new Error('Expected required');
  return status;
};

function setup() {
  let release: unknown = structuredClone(syntheticRelease);
  let time = Date.parse('2026-01-01T00:00Z');
  const store = new MemorySiteTermsReceiptStore();
  const insert = jest.spyOn(store, 'insertIfAbsent');
  const service = createSiteTermsReceiptService({
    store, getApprovedRelease: () => release, secret: Buffer.alloc(32, 1), now: () => time,
  });
  return { service, insert, release: (value: unknown) => release = value, advance: (ms: number) => time += ms, store };
}

test('draft/absent release is never presented for acceptance and cannot create receipts', async () => {
  const { service, release, insert } = setup();
  const form = acceptanceRequest(required(await service.status(GUEST)));
  release({ ...syntheticRelease, state: 'draft' });
  expect(await service.status(GUEST)).toEqual({ state: 'not_available' });
  expect(await service.accept(GUEST, form)).toEqual({ ok: false, code: 'NOT_AVAILABLE' });
  release({ ...syntheticRelease, state: 'published', releaseId: 'DRAFT-123' });
  expect(await service.status(GUEST)).toEqual({ state: 'not_available' });
  release(null);
  expect(await service.status(GUEST)).toEqual({ state: 'not_available' });
  expect(insert).not.toHaveBeenCalled();
});

test('visiting/checking status does not imply acceptance; only an explicit valid submit writes a receipt', async () => {
  const { service, insert } = setup();
  const form = acceptanceRequest(required(await service.status(GUEST)));
  expect((await service.status(GUEST)).state).toBe('required');
  expect(insert).not.toHaveBeenCalled();
  for (const invalid of [
    { ...form, agreed: false }, { ...form, agreed: 'true' }, { ...form, agreed: undefined },
    { ...form, owner: ACCOUNT.id }, { ...form, acceptedAt: '1999' }, { ...form, action: 'view' },
  ]) {
    expect(await service.accept(GUEST, invalid)).toEqual({ ok: false, code: 'INVALID_REQUEST' });
  }
  expect(insert).not.toHaveBeenCalled();
  expect(await service.accept(GUEST, form)).toEqual({
    ok: true, status: { state: 'accepted', release: syntheticRelease, acceptedAt: '2026-01-01T00:00:00.000Z' },
  });
  expect(insert).toHaveBeenCalledTimes(1);
  const receipt = insert.mock.calls[0][0];
  expect(receipt.ownerKey).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(receipt)).not.toContain(GUEST.id);
  expect(receipt.method).toBe('affirmative_checkbox_submit');
  expect((await service.status(GUEST)).state).toBe('accepted');
});

test('a receipt is idempotent even if two submit requests arrive; future visits keep original timestamp', async () => {
  const { service, advance } = setup();
  const form = acceptanceRequest(required(await service.status(ACCOUNT)));
  const [first, second] = await Promise.all([service.accept(ACCOUNT, form), service.accept(ACCOUNT, form)]);
  expect(first).toEqual(second);
  advance(60_000);
  expect(await service.accept(ACCOUNT, form)).toEqual(first);
  expect(await service.status(ACCOUNT)).toEqual(first.ok ? first.status : null);
});

test('guest, distinct guests and accounts are independent; a stale form cannot approve a different owner', async () => {
  const { service, insert } = setup();
  const guestForm = acceptanceRequest(required(await service.status(GUEST)));
  for (const other of [OTHER_GUEST, ACCOUNT, OTHER_ACCOUNT]) {
    expect(await service.accept(other, guestForm)).toEqual({ ok: false, code: 'CHALLENGE_INVALID' });
  }
  expect(insert).not.toHaveBeenCalled();
  expect((await service.accept(GUEST, guestForm)).ok).toBe(true);
  for (const other of [OTHER_GUEST, ACCOUNT, OTHER_ACCOUNT]) {
    expect((await service.status(other)).state).toBe('required');
  }
  const accountForm = acceptanceRequest(required(await service.status(ACCOUNT)));
  expect((await service.accept(ACCOUNT, accountForm)).ok).toBe(true);
  expect((await service.status(OTHER_ACCOUNT)).state).toBe('required');
});

test('changed version or changed document bytes invalidate prior release and stale submit', async () => {
  const { service, release } = setup();
  const form = acceptanceRequest(required(await service.status(ACCOUNT)));
  await service.accept(ACCOUNT, form);
  release({ ...syntheticRelease, terms: { ...syntheticRelease.terms, sha256: 'c'.repeat(64) } });
  expect(await service.accept(ACCOUNT, form)).toEqual({ ok: false, code: 'RELEASE_CHANGED' });
  expect((await service.status(ACCOUNT)).state).toBe('required');
  const newForm = acceptanceRequest(required(await service.status(ACCOUNT)));
  expect((await service.accept(ACCOUNT, newForm)).ok).toBe(true);
  release({ ...syntheticRelease, releaseId: 'synthetic-release-2' });
  expect((await service.status(ACCOUNT)).state).toBe('required');
});

test('invalid challenge, expired form and untrusted identity cannot grant acceptance', async () => {
  const { service, insert, advance } = setup();
  const form = acceptanceRequest(required(await service.status(ACCOUNT)));
  expect(await service.accept(ACCOUNT, { ...form, challenge: form.challenge.slice(0, -1) + 'X' }))
    .toEqual({ ok: false, code: 'CHALLENGE_INVALID' });
  advance(30 * 60 * 1000);
  expect(await service.accept(ACCOUNT, form)).toEqual({ ok: false, code: 'CHALLENGE_INVALID' });
  await expect(service.status({ kind: 'guest', id: 'auth:' + ACCOUNT.id })).rejects.toThrow(/verified server owner/);
  expect(insert).not.toHaveBeenCalled();
  expect((await service.accept(ACCOUNT, acceptanceRequest(required(await service.status(ACCOUNT))))).ok).toBe(true);
});

test('no browser-visible owner identifiers and no acceptance on corrupt release link', async () => {
  const { service, release } = setup();
  expect(JSON.stringify(await service.status(ACCOUNT))).not.toContain(ACCOUNT.id);
  release({ ...syntheticRelease, terms: { ...syntheticRelease.terms, href: '//external.example/terms' } });
  expect(await service.status(GUEST)).toEqual({ state: 'not_available' });
});
