/**
 * Resolving a link token to its agreement and recording the payer it reached (HOS-3359,
 * "Agreement link", AC-4.4, AC-4.8, AC-4.11, AC-4.14).
 *
 * The token is a secret: only its hash leaves this module, and no error, log or result carries
 * the token or anything of the agreement behind a dead link.
 */

import {
    agreementLinkModel,
    type DrizzleClient,
    eq,
    findPendingAttemptById,
    subscriptions
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { agreementNotCard } from './agreement-errors.ts';
import { hashAgreementLinkToken } from './agreement-link.service.ts';
import {
    type AgreementGoneCause,
    type AgreementLinkFacts,
    type AgreementRevokeReason,
    decideAgreementLinkDeadEnd
} from './agreement-link-precedence.ts';
import { isCheckoutPending } from './resolve-agreement-payer-reuse.ts';

/** `error.reason` of every 410 a dead link answers. */
export const AGREEMENT_LINK_NO_LONGER_VALID = 'AGREEMENT_LINK_NO_LONGER_VALID';

/** What a known token points at. For server use only: a dead link must never reveal it. */
export interface AgreementLinkTarget {
    readonly linkId: string;
    readonly locale: string;
    readonly customerUserId: string;
    readonly agreementId: string;
    readonly versionId: string;
    readonly livePayerId: string | null;
}

/** The facts of one token, and what it points at (`null` for an unknown token). */
export interface ResolvedAgreementLink {
    readonly facts: AgreementLinkFacts;
    readonly target: AgreementLinkTarget | null;
}

/** An unknown token has no version: only `link` is read by the precedence (row 1). */
const UNKNOWN_LINK: ResolvedAgreementLink = {
    facts: {
        link: null,
        versionStatus: 'UNKNOWN',
        agreementStatus: 'UNKNOWN',
        paymentMethod: 'CARD',
        livePayerStatus: null,
        checkoutPending: false
    },
    target: null
};

/**
 * Reads what {@link decideAgreementLinkDeadEnd} needs about one token. It takes no lock: the
 * authorize transaction calls it again with its `tx` after locking the agreement and its versions,
 * which every writer of a link also locks.
 *
 * @param input.tx - The caller's transaction; without one it reads the committed state
 * @param input.token - The plaintext token; it is hashed here and never kept
 * @param input.now - The caller's clock, for the authorization window of the pending checkout
 * @returns The facts, and the target of a known token
 */
export async function readAgreementLinkFacts(input: {
    readonly tx?: DrizzleClient;
    readonly token: string;
    readonly now: Date;
}): Promise<ResolvedAgreementLink> {
    const { tx, token, now } = input;
    const row = await agreementLinkModel.findByTokenHash({
        tokenHash: hashAgreementLinkToken(token),
        tx
    });
    if (!row) return UNKNOWN_LINK;
    const { link, version, agreement, livePayer } = row;
    const attempt = livePayer
        ? await findPendingAttemptById({ subscriptionId: livePayer.id, tx })
        : null;
    return {
        facts: {
            link: {
                revokedAt: link.revokedAt,
                revokeReason: link.revokeReason as AgreementRevokeReason | null,
                expiresAt: link.expiresAt,
                consumedAt: link.consumedAt
            },
            versionStatus: version.status,
            agreementStatus: agreement.status,
            paymentMethod: version.paymentMethod as AgreementLinkFacts['paymentMethod'],
            livePayerStatus: livePayer?.status ?? null,
            checkoutPending:
                livePayer !== null &&
                isCheckoutPending({ payer: livePayer, key: attempt?.idempotencyKey ?? null, now })
        },
        target: {
            linkId: link.id,
            locale: link.locale,
            customerUserId: link.customerUserId,
            agreementId: agreement.id,
            versionId: version.id,
            livePayerId: livePayer?.id ?? null
        }
    };
}

const linkNotFound = (): ServiceError =>
    new ServiceError(ServiceErrorCode.NOT_FOUND, 'Payment link not found');

/** One message for every cause: only `details.cause` changes, and it names nothing. */
const linkNoLongerValid = (cause: AgreementGoneCause): ServiceError =>
    new ServiceError(
        ServiceErrorCode.GONE,
        'This payment link is no longer valid',
        { cause },
        AGREEMENT_LINK_NO_LONGER_VALID
    );

/**
 * Refuses a dead token with rows 1 to 6 of AC-4.14. The error carries nothing of the agreement.
 *
 * @param input.facts - The facts {@link readAgreementLinkFacts} read
 * @param input.now - The caller's clock
 * @throws {ServiceError} 404 `NOT_FOUND` for an unknown token; 410 `GONE` with reason
 *   `AGREEMENT_LINK_NO_LONGER_VALID` and `details.cause` for a dead one
 */
export function assertAgreementLinkAlive(input: {
    readonly facts: AgreementLinkFacts;
    readonly now: Date;
}): void {
    const dead = decideAgreementLinkDeadEnd(input);
    if (!dead) return;
    throw dead.kind === 'NOT_FOUND' ? linkNotFound() : linkNoLongerValid(dead.cause);
}

/**
 * Records on a CARD link the payer its LINK authorize ended at ("Which payer a link records"):
 * the inserted, reused, re-created or replacement payer. The payer is always overwritten and the
 * first `consumed_at` is kept. A My account authorize never calls this.
 *
 * The caller already holds the agreement, its versions and the payer, so two uses of one link
 * queue there; the link row is the last lock of the order.
 *
 * @param input.tx - The authorize transaction
 * @param input.linkId - The link, from {@link readAgreementLinkFacts}
 * @param input.payerSubscriptionId - The payer the authorization ends at
 * @param input.now - The act's instant
 * @throws {ServiceError} 409 `AGREEMENT_NOT_CARD` for a MANUAL payer, whose link is read-only
 * @throws When the link was revoked or the payer is not the pending one of its version: the whole
 *   transaction must roll back
 */
export async function consumeAgreementLink(input: {
    readonly tx: DrizzleClient;
    readonly linkId: string;
    readonly payerSubscriptionId: string;
    readonly now: Date;
}): Promise<void> {
    const { tx, linkId, payerSubscriptionId, now } = input;
    const [payer] = await tx
        .select({ paymentMethod: subscriptions.paymentMethod })
        .from(subscriptions)
        .where(eq(subscriptions.id, payerSubscriptionId))
        .for('update');
    if (payer?.paymentMethod === 'MANUAL') throw agreementNotCard();
    if (!(await agreementLinkModel.recordPayer({ linkId, payerSubscriptionId, now }, tx)))
        throw new Error('Agreement link cannot record this payer');
}
