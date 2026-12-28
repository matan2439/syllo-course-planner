import { publishedSiteTermsSchema, samePublishedRelease, type PublishedSiteTerms } from '../../shared/legal/site_terms';
import { releaseFingerprint, type SiteTermsReceipt, type SiteTermsReceiptStore } from './site_terms_receipts';

/** Existing postgres.js server-side connection shape. No credential acquisition or route mounting. */
interface ReceiptSqlExecutor {
  unsafe(query: string, parameters?: readonly unknown[]): Promise<Array<Record<string, unknown>>>;
}
interface ReceiptSql extends ReceiptSqlExecutor {
  begin<T>(fn: (tx: ReceiptSqlExecutor) => Promise<T>): Promise<T>;
}

const HASH = /^[0-9a-f]{64}$/;
const METHOD = 'affirmative_checkbox_submit';
const unavailable = () => new Error('Site terms receipt storage unavailable or release not approved');

function validateKey(ownerKey: string, fingerprint: string): void {
  if (!HASH.test(ownerKey) || !HASH.test(fingerprint)) throw unavailable();
}

// Every lookup includes the registered immutable document metadata, even when
// the owner has no receipt. An unregistered/stale manifest fails closed rather
// than presenting an unapproved form or forging a fresh acceptance.
async function lookup(sql: ReceiptSqlExecutor, ownerKey: string, fingerprint: string): Promise<{
  release: PublishedSiteTerms;
  receipt: SiteTermsReceipt | null;
}> {
  validateKey(ownerKey, fingerprint);
  const rows = await sql.unsafe(`
    SELECT r.fingerprint, r.release_id, r.presentation_version,
           t.version AS terms_version, t.sha256 AS terms_sha256,
           p.version AS privacy_version, p.sha256 AS privacy_sha256,
           a.owner_key, a.accepted_at, a.method
      FROM site_terms_private.active_release current_release
      JOIN site_terms_private.approved_releases r ON r.fingerprint = current_release.fingerprint
      JOIN site_terms_private.documents t ON t.version = r.terms_version
      JOIN site_terms_private.documents p ON p.version = r.privacy_version
      LEFT JOIN site_terms_private.receipts a
        ON a.release_fingerprint = r.fingerprint AND a.owner_key = $1
     WHERE r.fingerprint = $2 AND r.approved_at <= statement_timestamp()
  `, [ownerKey, fingerprint]);
  if (rows.length !== 1) throw unavailable();
  const row = rows[0];
  const parsed = publishedSiteTermsSchema.safeParse({
    state: 'published', releaseId: row.release_id,
    terms: { version: row.terms_version, sha256: row.terms_sha256, href: '/legal/archive/' + String(row.terms_version) },
    privacyNotice: { version: row.privacy_version, sha256: row.privacy_sha256, href: '/legal/archive/' + String(row.privacy_version) },
    presentationVersion: row.presentation_version,
  });
  if (!parsed.success || row.fingerprint !== fingerprint || releaseFingerprint(parsed.data) !== fingerprint) throw unavailable();
  const release = parsed.data;
  if (row.owner_key === null && row.accepted_at === null && row.method === null) return { release, receipt: null };
  if (row.owner_key !== ownerKey || row.method !== METHOD || row.accepted_at == null) throw unavailable();
  const accepted = row.accepted_at instanceof Date
    ? row.accepted_at : typeof row.accepted_at === 'string' ? new Date(row.accepted_at) : null;
  if (!accepted || !Number.isFinite(accepted.getTime())) throw unavailable();
  return { release, receipt: { ownerKey, releaseFingerprint: fingerprint, release, acceptedAt: accepted.toISOString(), method: METHOD } };
}

/**
 * Staged durable adapter, not wired to any deployed handler. The supplied
 * connection must execute as a trusted server role with narrowly scoped rights.
 * Registration of a release and archive bytes is a separate manual review.
 * Receipt timestamps come from PostgreSQL, never the request or client clock.
 */
export class PostgresSiteTermsReceiptStore implements SiteTermsReceiptStore {
  constructor(private readonly sql: ReceiptSql) {}

  async find(ownerKey: string, fingerprint: string): Promise<SiteTermsReceipt | null> {
    try {
      return (await lookup(this.sql, ownerKey, fingerprint)).receipt;
    } catch {
      // Do not leak SQL parameters, internal schema, or credentials to callers.
      throw unavailable();
    }
  }

  async insertIfAbsent(receipt: SiteTermsReceipt): Promise<SiteTermsReceipt> {
    try {
      validateKey(receipt.ownerKey, receipt.releaseFingerprint);
      const parsed = publishedSiteTermsSchema.safeParse(receipt.release);
      if (!parsed.success || receipt.method !== METHOD
          || releaseFingerprint(parsed.data) !== receipt.releaseFingerprint) throw unavailable();

      return await this.sql.begin(async (tx) => {
        const existing = await lookup(tx, receipt.ownerKey, receipt.releaseFingerprint);
        if (!samePublishedRelease(existing.release, parsed.data)) throw unavailable();
        if (existing.receipt) return existing.receipt;
        // A unique key arbitrates simultaneous workers. Never use ON CONFLICT
        // DO UPDATE, even as a no-op: receipt timestamps and archive are immutable.
        await tx.unsafe(`
          INSERT INTO site_terms_private.receipts (owner_key, release_fingerprint)
          SELECT $1, r.fingerprint FROM site_terms_private.active_release current_release
          JOIN site_terms_private.approved_releases r ON r.fingerprint = current_release.fingerprint
          WHERE r.fingerprint = $2 AND r.approved_at <= statement_timestamp()
          ON CONFLICT (owner_key, release_fingerprint) DO NOTHING
        `, [receipt.ownerKey, receipt.releaseFingerprint]);
        // Separate statement under default READ COMMITTED sees the winner if
        // concurrent insertion blocked our INSERT. Under stricter isolation an
        // aborted transaction fails closed; the caller may recheck status later.
        const winner = (await lookup(tx, receipt.ownerKey, receipt.releaseFingerprint)).receipt;
        if (!winner) throw unavailable();
        return winner;
      });
    } catch {
      throw unavailable();
    }
  }
}
