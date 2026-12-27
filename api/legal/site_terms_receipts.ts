import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  publishedSiteTermsSchema,
  siteTermsAcceptRequestSchema,
  type PublishedSiteTerms,
  type SiteTermsAcceptResult,
  type SiteTermsStatus,
} from '../../shared/legal/site_terms';
import { isWellFormedOwnerId } from '../ai/session_owner';

/**
 * Offline/server-side prototype. This module is deliberately not a deployed
 * handler and never obtains DB credentials. A future route must use verified
 * account identity or the server-issued guest cookie, never an id in JSON.
 */
export type SiteTermsOwner =
  | { kind: 'account'; id: string }
  | { kind: 'guest'; id: string };

export interface SiteTermsReceipt {
  ownerKey: string;
  releaseFingerprint: string;
  release: PublishedSiteTerms;
  acceptedAt: string;
  method: 'affirmative_checkbox_submit';
}

export interface SiteTermsReceiptStore {
  find(ownerKey: string, fingerprint: string): Promise<SiteTermsReceipt | null>;
  /** Durable adapter must implement an atomic unique insert, returning the original on replay. */
  insertIfAbsent(receipt: SiteTermsReceipt): Promise<SiteTermsReceipt>;
}

/** Test/synthetic data only. Not durable across workers or process restarts. */
export class MemorySiteTermsReceiptStore implements SiteTermsReceiptStore {
  private readonly rows = new Map<string, SiteTermsReceipt>();

  async find(ownerKey: string, fingerprint: string): Promise<SiteTermsReceipt | null> {
    const row = this.rows.get(JSON.stringify([ownerKey, fingerprint]));
    return row ? structuredClone(row) : null;
  }

  async insertIfAbsent(receipt: SiteTermsReceipt): Promise<SiteTermsReceipt> {
    const key = JSON.stringify([receipt.ownerKey, receipt.releaseFingerprint]);
    const original = this.rows.get(key);
    if (original) return structuredClone(original);
    this.rows.set(key, structuredClone(receipt));
    return structuredClone(receipt);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHALLENGE_TTL_MS = 30 * 60 * 1000;

function validateOwner(owner: SiteTermsOwner): void {
  if ((owner.kind === 'account' && UUID.test(owner.id)) ||
      (owner.kind === 'guest' && isWellFormedOwnerId(owner.id))) return;
  throw new Error('A verified server owner is required');
}

export function releaseFingerprint(release: PublishedSiteTerms): string {
  // Explicit field order, including hashes and exact presentation. Changing
  // even a hash at a reused version cannot accidentally match an old receipt.
  return createHash('sha256').update(JSON.stringify([
    release.releaseId,
    release.terms.version, release.terms.sha256, release.terms.href,
    release.privacyNotice.version, release.privacyNotice.sha256, release.privacyNotice.href,
    release.presentationVersion,
  ])).digest('hex');
}

export function createSiteTermsReceiptService(options: {
  store: SiteTermsReceiptStore;
  /** Only verified, immutable published releases are eligible. Return null until legal approval. */
  getApprovedRelease(): unknown;
  secret: Buffer;
  now?: () => number;
}) {
  if (options.secret.length < 32) throw new Error('A server secret of at least 32 bytes is required');
  const secret = Buffer.from(options.secret);
  const now = options.now ?? Date.now;
  const mac = (fields: unknown[]) => createHmac('sha256', secret)
    .update(JSON.stringify(fields)).digest('hex');

  function currentRelease(): PublishedSiteTerms | null {
    const release = publishedSiteTermsSchema.safeParse(options.getApprovedRelease());
    return release.success ? release.data : null;
  }

  function ownerKey(owner: SiteTermsOwner): string {
    validateOwner(owner);
    // No raw account id or guest token in a stored receipt, browser response,
    // or challenge. Keep account and guest domains distinct; never migrate consent.
    return mac(['site-terms-owner-v1', owner.kind, owner.kind === 'account' ? owner.id.toLowerCase() : owner.id]);
  }

  function challengeFor(key: string, fingerprint: string): string {
    const issued = now();
    const nonce = randomBytes(18).toString('base64url');
    return [issued, nonce, mac(['site-terms-challenge-v1', key, fingerprint, issued, nonce])].join('.');
  }

  function validChallenge(challenge: string, key: string, fingerprint: string): boolean {
    const match = /^(\d{1,16})\.([A-Za-z0-9_-]{24})\.([0-9a-f]{64})$/.exec(challenge);
    if (!match) return false;
    const [, time, nonce, signature] = match;
    const issued = Number(time);
    const age = now() - issued;
    if (!Number.isSafeInteger(issued) || !Number.isFinite(age) || age < 0 || age >= CHALLENGE_TTL_MS) return false;
    const expected = mac(['site-terms-challenge-v1', key, fingerprint, issued, nonce]);
    return timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
  }

  type Accepted = Extract<SiteTermsStatus, { state: 'accepted' }>;
  const statusOf = (receipt: SiteTermsReceipt): Accepted => ({
    state: 'accepted', release: receipt.release, acceptedAt: receipt.acceptedAt,
  });

  return {
    /** A status lookup or document view cannot create a receipt. */
    async status(owner: SiteTermsOwner): Promise<SiteTermsStatus> {
      const key = ownerKey(owner);
      const release = currentRelease();
      if (!release) return { state: 'not_available' };
      const fingerprint = releaseFingerprint(release);
      const old = await options.store.find(key, fingerprint);
      return old ? statusOf(old) : {
        state: 'required', release, challenge: challengeFor(key, fingerprint),
      };
    },

    /** The resolved owner is a separate server-controlled argument, not part of body. */
    async accept(owner: SiteTermsOwner, body: unknown): Promise<SiteTermsAcceptResult> {
      const key = ownerKey(owner);
      const request = siteTermsAcceptRequestSchema.safeParse(body);
      if (!request.success) return { ok: false, code: 'INVALID_REQUEST' };
      const release = currentRelease();
      if (!release) return { ok: false, code: 'NOT_AVAILABLE' };
      const data = request.data;
      if (data.releaseId !== release.releaseId ||
          data.termsSha256 !== release.terms.sha256 ||
          data.privacyNoticeSha256 !== release.privacyNotice.sha256 ||
          data.presentationVersion !== release.presentationVersion) {
        return { ok: false, code: 'RELEASE_CHANGED' };
      }
      const fingerprint = releaseFingerprint(release);
      // Bind this form to the same owner and legal bytes that the server
      // originally showed. A guest form cannot accept for a signed-in account.
      if (!validChallenge(data.challenge, key, fingerprint)) {
        return { ok: false, code: 'CHALLENGE_INVALID' };
      }
      const receipt = await options.store.insertIfAbsent({
        ownerKey: key, releaseFingerprint: fingerprint, release,
        acceptedAt: new Date(now()).toISOString(), method: 'affirmative_checkbox_submit',
      });
      return { ok: true, status: statusOf(receipt) };
    },
  };
}
