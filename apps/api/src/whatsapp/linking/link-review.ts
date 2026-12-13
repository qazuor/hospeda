/**
 * Link review request from the bot (HOS-2939 spec 6.2, 6.5, D-3, D-6).
 *
 * A number that is linked to another account taps "Pedir revisión". The
 * request is always created for the SENDER (Meta signed it); the tap carries
 * no data. Before creating anything the server revalidates the conflict: a
 * number that is free by now gets told so. Otherwise four rules decide, and
 * the bot answers the SAME text for all of them so nobody can tell an open
 * request, a capped number or a cooldown apart (no oracle):
 *
 * - one open request per number (partial unique index; a race is absorbed);
 * - at most {@link LINK_REVIEW_MAX_PER_WINDOW} requests per number per
 *   {@link LINK_REVIEW_WINDOW_MS}, resolved ones included;
 * - {@link LINK_REVIEW_REJECTION_COOLDOWN_MS} without a new request after a
 *   rejection.
 *
 * The requester account (D-6) is read from the link code the number sent with
 * its conflict, WITHOUT consuming it; an expired code leaves it null. These are
 * channel rules, not commercial values. Logs carry ids only.
 *
 * @module whatsapp/linking/link-review
 */

import {
    type WhatsappLinkCodeModel,
    type WhatsappLinkModel,
    type WhatsappLinkReviewRequestModel,
    whatsappLinkCodeModel,
    whatsappLinkModel,
    whatsappLinkReviewRequestModel
} from '@repo/db';
import { apiLogger } from '../../utils/logger';
import { createLinkReviewContext, type LinkReviewContextPort } from './link-review-context';

/** Requests one number may open per window (spec 6.5). */
export const LINK_REVIEW_MAX_PER_WINDOW = 3;

/** Window of the request cap: 30 days (spec 6.5). */
export const LINK_REVIEW_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** Quiet period after a rejection: 7 days (spec 6.5). */
export const LINK_REVIEW_REJECTION_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

/** Persistence and context ports of {@link requestLinkReview}. */
export interface RequestLinkReviewDeps {
    readonly links: Pick<WhatsappLinkModel, 'findActiveByPhone'>;
    readonly reviews: Pick<
        WhatsappLinkReviewRequestModel,
        'findPendingByPhone' | 'countRequestedSince' | 'findLastRejectedSince' | 'createPending'
    >;
    readonly codes: Pick<WhatsappLinkCodeModel, 'findPendingByHash'>;
    readonly context: LinkReviewContextPort;
}

/**
 * What happened to a tap. The bot maps `number_free` to its own text and every
 * other outcome to the same acknowledgement.
 */
export type RequestLinkReviewOutcome =
    | 'created'
    | 'already_pending'
    | 'capped'
    | 'cooldown'
    | 'number_free';

/** Result of {@link requestLinkReview}. */
export interface RequestLinkReviewResult {
    readonly outcome: RequestLinkReviewOutcome;
    /** The new request, only for `created`. */
    readonly requestId: string | null;
}

/** Resolves the real models lazily so importing this module needs no DB. */
const defaultDeps = (): RequestLinkReviewDeps => ({
    links: whatsappLinkModel,
    reviews: whatsappLinkReviewRequestModel,
    codes: whatsappLinkCodeModel,
    context: createLinkReviewContext()
});

/** Reads the requester account from the remembered code; null when unknown or expired. */
async function findRequesterUserId(input: {
    readonly phoneE164: string;
    readonly now: Date;
    readonly deps: RequestLinkReviewDeps;
}): Promise<string | null> {
    const { codeHash } = await input.deps.context.recall({
        phoneE164: input.phoneE164,
        now: input.now
    });
    if (codeHash === null) return null;
    return input.deps.codes.findPendingByHash({ codeHash, now: input.now });
}

/**
 * Handles a "Pedir revisión" tap.
 *
 * @param input - `phoneE164`: the canonical E.164 SENDER (the linking port
 *   already normalized it). `inboundId`: the tap row. `now`: the clock.
 * @param deps - Persistence and context ports (defaults to the real ones).
 * @returns The outcome and, when created, the request id.
 * @throws DbError on a persistence failure (the processor retries the row).
 */
export async function requestLinkReview(
    input: { readonly phoneE164: string; readonly inboundId: string; readonly now: Date },
    deps: RequestLinkReviewDeps = defaultDeps()
): Promise<RequestLinkReviewResult> {
    const { phoneE164, inboundId, now } = input;
    const refuse = (outcome: RequestLinkReviewOutcome): RequestLinkReviewResult => {
        apiLogger.info({ message: 'WhatsApp link review tap not queued', inboundId, outcome });
        return { outcome, requestId: null };
    };

    const active = await deps.links.findActiveByPhone({ phoneE164 });
    if (!active) return refuse('number_free');

    if (await deps.reviews.findPendingByPhone({ phoneE164 })) return refuse('already_pending');

    const recent = await deps.reviews.countRequestedSince({
        phoneE164,
        since: new Date(now.getTime() - LINK_REVIEW_WINDOW_MS)
    });
    if (recent >= LINK_REVIEW_MAX_PER_WINDOW) return refuse('capped');

    const rejected = await deps.reviews.findLastRejectedSince({
        phoneE164,
        since: new Date(now.getTime() - LINK_REVIEW_REJECTION_COOLDOWN_MS)
    });
    if (rejected) return refuse('cooldown');

    const requesterUserId = await findRequesterUserId({ phoneE164, now, deps });
    const created = await deps.reviews.createPending({
        phoneE164,
        requestedInboundId: inboundId,
        requesterUserId,
        targetLinkId: active.id,
        now
    });
    if (!created) return refuse('already_pending');

    apiLogger.info({
        message: 'WhatsApp link review requested',
        inboundId,
        requestId: created.id,
        targetLinkId: active.id,
        hasRequester: requesterUserId !== null
    });
    return { outcome: 'created', requestId: created.id };
}
