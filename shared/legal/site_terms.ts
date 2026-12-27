import { z } from 'zod';

/**
 * Platform terms (separate from the paid checkout disclosures in shared/billing).
 * This is a staged wire contract only; no published release exists yet.
 */
export const TERMS_PRESENTATION_VERSION = 'site-terms-checkbox-v1' as const;

const versionSchema = z.string().min(1).max(100)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/)
  .refine((value) => !/draft/i.test(value), 'Draft versions cannot be accepted');
const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * The release manifest points to version-pinned, same-origin documents.
 * A production adapter must actually serve and retain these immutable bytes.
 */
export const legalDocumentSchema = z.object({
  version: versionSchema,
  sha256: sha256Schema,
  href: z.string().max(300).regex(/^\/legal\/archive\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/),
}).strict().refine((doc) => doc.href === '/legal/archive/' + doc.version, 'Archive path must be version-pinned');

export const publishedSiteTermsSchema = z.object({
  state: z.literal('published'),
  releaseId: versionSchema,
  terms: legalDocumentSchema,
  privacyNotice: legalDocumentSchema,
  presentationVersion: z.literal(TERMS_PRESENTATION_VERSION),
}).strict().refine((release) => release.terms.href !== release.privacyNotice.href, 'Terms and privacy must be distinct documents');

export type PublishedSiteTerms = z.infer<typeof publishedSiteTermsSchema>;

export const siteTermsAcceptRequestSchema = z.object({
  action: z.literal('accept'),
  releaseId: versionSchema,
  termsSha256: sha256Schema,
  privacyNoticeSha256: sha256Schema,
  presentationVersion: z.literal(TERMS_PRESENTATION_VERSION),
  challenge: z.string().min(32).max(256),
  agreed: z.literal(true),
}).strict();
export type SiteTermsAcceptRequest = z.infer<typeof siteTermsAcceptRequestSchema>;

const acceptedStatusSchema = z.object({
  state: z.literal('accepted'), release: publishedSiteTermsSchema, acceptedAt: z.string().datetime(),
}).strict();

export const siteTermsStatusSchema = z.union([
  z.object({ state: z.literal('not_available') }).strict(),
  z.object({ state: z.literal('required'), release: publishedSiteTermsSchema, challenge: z.string().min(32).max(256) }).strict(),
  acceptedStatusSchema,
]);
export type SiteTermsStatus = z.infer<typeof siteTermsStatusSchema>;

export const siteTermsAcceptResultSchema = z.union([
  z.object({ ok: z.literal(true), status: acceptedStatusSchema }).strict(),
  z.object({ ok: z.literal(false), code: z.enum(['INVALID_REQUEST', 'NOT_AVAILABLE', 'RELEASE_CHANGED', 'CHALLENGE_INVALID']) }).strict(),
]);
export type SiteTermsAcceptResult = z.infer<typeof siteTermsAcceptResultSchema>;

export function samePublishedRelease(a: PublishedSiteTerms, b: PublishedSiteTerms): boolean {
  return a.releaseId === b.releaseId && a.presentationVersion === b.presentationVersion &&
    a.terms.version === b.terms.version && a.terms.sha256 === b.terms.sha256 && a.terms.href === b.terms.href &&
    a.privacyNotice.version === b.privacyNotice.version &&
    a.privacyNotice.sha256 === b.privacyNotice.sha256 && a.privacyNotice.href === b.privacyNotice.href;
}

/** Only called in response to an explicitly checked and submitted form. */
export function acceptanceRequest(status: Extract<SiteTermsStatus, { state: 'required' }>): SiteTermsAcceptRequest {
  return {
    action: 'accept',
    releaseId: status.release.releaseId,
    termsSha256: status.release.terms.sha256,
    privacyNoticeSha256: status.release.privacyNotice.sha256,
    presentationVersion: status.release.presentationVersion,
    challenge: status.challenge,
    agreed: true,
  };
}
