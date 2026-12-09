/**
 * Admin resolution of a WhatsApp link review request (HOS-2939 §6.4–6.7).
 *
 * In one transaction:
 *  1. lock the request row (`FOR UPDATE`): two admins acting at once must not
 *     both resolve it;
 *  2. refuse anything not `PENDING`;
 *  3. read the number's CURRENT active link and require it to be the
 *     request's `target_link_id`. None left, or a different link (the owner
 *     unlinked and the number was linked again), makes the request
 *     `SUPERSEDED`: a link nobody asked about is never revoked;
 *  4. on revoke, revoke that link with the admin and reason (`ADMIN` kind);
 *  5. mark the request resolved.
 *
 * After the commit, best-effort and never failing the call:
 *  - the WhatsApp notice to the number, if its 24 h window is open (D-5),
 *    marking `requester_notified_at` only when it was sent. Otherwise the
 *    linking port delivers it on the number's next inbound;
 *  - the emails (D-2, D-5);
 *  - an audit entry with ids only, never the number (AC-18).
 *
 * @module whatsapp/linking/link-review-resolve
 */

import {
    type DrizzleClient,
    whatsappInboundMessageModel,
    whatsappLinkModel,
    whatsappLinkReviewRequestModel,
    withTransaction
} from '@repo/db';
import { notifyLinkReviewOutcome } from '../../lib/whatsapp-link-review-notifications';
import { AuditEventType, auditLog } from '../../utils/audit-logger';
import { env } from '../../utils/env';
import { apiLogger } from '../../utils/logger';
import { sendWhatsAppMessage } from '../channel/outbound-sender';
import { buildLinkReviewRejectedNotice, WHATSAPP_COPY } from '../copy';
import { CONTACT_PATH } from './linking-port';

/** What the admin chose. */
export type LinkReviewAction = 'revoke' | 'reject';

/** Input of {@link resolveLinkReview}. */
export interface ResolveLinkReviewInput {
    readonly requestId: string;
    readonly action: LinkReviewAction;
    /** Admin acting. */
    readonly actorId: string;
    /** Admin's reason, already validated (10–500 chars). Internal only. */
    readonly reason: string;
    readonly now: Date;
}

/** Outcome of {@link resolveLinkReview}. */
export type ResolveLinkReviewResult =
    | { readonly status: 'resolved'; readonly id: string; readonly outcome: 'REVOKED' | 'REJECTED' }
    | { readonly status: 'not_found' }
    /** Already resolved, or found with no active link left (now SUPERSEDED). */
    | { readonly status: 'not_pending'; readonly current: string };

/** What the post-commit steps need, captured inside the transaction. */
interface Committed {
    readonly id: string;
    readonly outcome: 'REVOKED' | 'REJECTED';
    readonly phoneE164: string;
    readonly linkId: string;
    readonly revokedUserId: string;
    readonly requesterUserId: string | null;
}

type TxResult = { readonly result: ResolveLinkReviewResult; readonly committed: Committed | null };

/** Collaborators of {@link resolveLinkReview}; real ones by default. */
export interface ResolveLinkReviewDeps {
    readonly runInTransaction: <T>(fn: (tx: DrizzleClient) => Promise<T>) => Promise<T>;
    readonly reviews: Pick<
        typeof whatsappLinkReviewRequestModel,
        'findByIdForUpdate' | 'resolve' | 'markRequesterNotified'
    >;
    readonly links: Pick<typeof whatsappLinkModel, 'findActiveByPhone' | 'revokeById'>;
    readonly inbound: Pick<typeof whatsappInboundMessageModel, 'findLatestByPhone'>;
    /** Sends the WhatsApp notice; the sender enforces the 24 h window. */
    readonly sendNotice: (args: {
        readonly toE164: string;
        readonly inboundId: string;
        readonly kind: 'link_review_resolved' | 'link_review_rejected';
        readonly text: string;
    }) => Promise<{ readonly ok: boolean }>;
    readonly notifyEmails: typeof notifyLinkReviewOutcome;
    readonly audit: typeof auditLog;
    readonly contactUrl: () => string;
}

const defaultDeps = (): ResolveLinkReviewDeps => ({
    runInTransaction: (fn) => withTransaction(fn),
    reviews: whatsappLinkReviewRequestModel,
    links: whatsappLinkModel,
    inbound: whatsappInboundMessageModel,
    sendNotice: async ({ toE164, inboundId, kind, text }) => {
        const result = await sendWhatsAppMessage({
            userId: null,
            toE164,
            kind,
            inboundId,
            content: { type: 'text', body: text }
        });
        return { ok: result.ok };
    },
    notifyEmails: notifyLinkReviewOutcome,
    audit: auditLog,
    contactUrl: () => `${env.HOSPEDA_SITE_URL.replace(/\/+$/, '')}${CONTACT_PATH}`
});

/**
 * Revokes the number's active link or rejects the request.
 *
 * @param input - Request, action, admin, reason and clock.
 * @param deps - Collaborators; real ones by default.
 * @returns `resolved`, `not_found` (404) or `not_pending` (409).
 */
export async function resolveLinkReview(
    input: ResolveLinkReviewInput,
    deps: ResolveLinkReviewDeps = defaultDeps()
): Promise<ResolveLinkReviewResult> {
    const { result, committed } = await deps.runInTransaction(async (tx): Promise<TxResult> => {
        const request = await deps.reviews.findByIdForUpdate({ id: input.requestId, tx });
        if (!request) return { result: { status: 'not_found' }, committed: null };
        if (request.status !== 'PENDING') {
            return { result: { status: 'not_pending', current: request.status }, committed: null };
        }

        const link = await deps.links.findActiveByPhone({ phoneE164: request.phoneE164, tx });
        // The request was about ONE link. Gone, or replaced by another link of the
        // same number (unlinked and relinked meanwhile): nothing left to decide,
        // and a different link is never revoked on its behalf.
        if (!link || link.id !== request.targetLinkId) {
            await deps.reviews.resolve({
                id: request.id,
                status: 'SUPERSEDED',
                resolvedBy: null,
                reason: null,
                now: input.now,
                tx
            });
            return { result: { status: 'not_pending', current: 'SUPERSEDED' }, committed: null };
        }

        if (input.action === 'revoke') {
            const revoked = await deps.links.revokeById({
                linkId: link.id,
                revokedBy: input.actorId,
                reason: input.reason,
                now: input.now,
                tx
            });
            // The row lock is on the request, not the link: an owner unlink can
            // still win the race. Then there is nothing to revoke any more.
            if (!revoked) {
                await deps.reviews.resolve({
                    id: request.id,
                    status: 'SUPERSEDED',
                    resolvedBy: null,
                    reason: null,
                    now: input.now,
                    tx
                });
                return {
                    result: { status: 'not_pending', current: 'SUPERSEDED' },
                    committed: null
                };
            }
        }

        const outcome = input.action === 'revoke' ? 'REVOKED' : 'REJECTED';
        await deps.reviews.resolve({
            id: request.id,
            status: outcome,
            resolvedBy: input.actorId,
            reason: input.reason,
            now: input.now,
            tx
        });
        return {
            result: { status: 'resolved', id: request.id, outcome },
            committed: {
                id: request.id,
                outcome,
                phoneE164: request.phoneE164,
                linkId: link.id,
                revokedUserId: link.userId,
                requesterUserId: request.requesterUserId
            }
        };
    });

    if (committed) await afterCommit({ committed, actorId: input.actorId, now: input.now, deps });
    return result;
}

/** Notices and audit; each step isolated so one failure never hides the rest. */
async function afterCommit(args: {
    readonly committed: Committed;
    readonly actorId: string;
    readonly now: Date;
    readonly deps: ResolveLinkReviewDeps;
}): Promise<void> {
    const { committed: c, deps } = args;

    deps.audit({
        auditEvent: AuditEventType.WHATSAPP_LINK_REVIEW_RESOLVED,
        actorId: args.actorId,
        resourceType: 'whatsapp_link_review_request',
        resourceId: c.id,
        outcome: c.outcome,
        linkId: c.outcome === 'REVOKED' ? c.linkId : null
    });

    try {
        const latest = await deps.inbound.findLatestByPhone({ phoneE164: c.phoneE164 });
        if (latest) {
            const sent = await deps.sendNotice({
                toE164: c.phoneE164,
                inboundId: latest.id,
                kind: c.outcome === 'REVOKED' ? 'link_review_resolved' : 'link_review_rejected',
                text:
                    c.outcome === 'REVOKED'
                        ? WHATSAPP_COPY.linkReviewApproved
                        : buildLinkReviewRejectedNotice({ contactUrl: deps.contactUrl() })
            });
            if (sent.ok) await deps.reviews.markRequesterNotified({ id: c.id, now: args.now });
        }
    } catch (error) {
        apiLogger.warn(
            { error, requestId: c.id },
            '[link-review-resolve] WhatsApp notice failed; it stays owed for the next inbound'
        );
    }

    await deps.notifyEmails({
        requestId: c.id,
        status: c.outcome,
        revokedAccountUserId: c.outcome === 'REVOKED' ? c.revokedUserId : null,
        requesterUserId: c.requesterUserId
    });
}
