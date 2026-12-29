import {
    agreementModel,
    agreements,
    and,
    eq,
    findPendingAttemptById,
    getDb,
    idempotencyKeys,
    partnerApplicationModel,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode, StartSubscriptionRequestSchema } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { cancelOurAuthorization } from '../reconciliation/cancel-our-authorization';
import {
    buildAgreementReturnUrl,
    normalizeAgreementLocale
} from '../subscription/authorization-return-url';
import { closeDeclinedAttempts } from '../subscription/close-declined-attempts';
import { newPaidSignupsFrozen } from '../subscription/paid-signups-freeze';
import { AppliedAuthorizationResultSchema } from '../subscription/resolve-live-commitment';
import {
    authorizePendingSubscription,
    type StartSubscriptionPorts
} from '../subscription/start-subscription.service';
import { agreementNotFound } from './agreement-errors';
import { claimAgreementAuthorization } from './claim-agreement-authorization';
import { evaluateAgreementAuthorizationPreflight } from './evaluate-agreement-authorize';
import {
    type AgreementAttemptToReplace,
    readAgreementAttemptToReplace
} from './read-agreement-attempt-to-replace';
import { isCheckoutPending, maskPayerEmail } from './resolve-agreement-payer-reuse';

const logger = createLogger('authorize-agreement');

/** Session authorization input; the account, never a request URL, selects the return locale. */
export interface AuthorizeAgreementInput {
    readonly agreementId: string;
    readonly versionId: string;
    readonly via: { readonly kind: 'SESSION'; readonly actorUserId: string };
    readonly payerEmail?: string;
}

/** Only the provider, clock, notice and configured site origin cross this boundary. */
export type AuthorizeAgreementPorts = Pick<
    StartSubscriptionPorts,
    'provider' | 'clock' | 'beforeCancelNotice'
> & { readonly siteUrl: string };

/** Protected response: the declared email is always masked. */
export interface AuthorizeAgreementResult {
    readonly payerSubscriptionId: string;
    readonly checkoutUrl: string;
    readonly reused: boolean;
    readonly declaredPayerEmailMasked: string | null;
}

/**
 * Cancels the replaced preapproval, best effort: the claim has committed and recorded the
 * decision, so a failure never loses the new checkout and `our-cancellation-retry` finishes it.
 */
async function cancelReplacedAttempt(
    input: { readonly replaced: AgreementAttemptToReplace; readonly customerUserId: string },
    ports: AuthorizeAgreementPorts
): Promise<void> {
    const { payerId: subscriptionId, providerId: authorizationId } = input.replaced;
    try {
        await cancelOurAuthorization(
            {
                subscriptionId,
                userId: input.customerUserId,
                authorizationId,
                kind: 'ATTEMPT_REPLACED'
            },
            ports
        );
    } catch (error) {
        // Name only: the error of a notice port may carry the recipient.
        logger.error(
            { subscriptionId, errorName: error instanceof Error ? error.name : typeof error },
            'Preapproval of a replaced attempt will be cancelled by the sweep'
        );
    }
}

/**
 * Authorize an offered CARD agreement. Unlocked refusals and declined-provider closing precede
 * the atomic claim; the provider creation runs only after that claim has committed.
 */
export async function authorizeAgreement(
    input: AuthorizeAgreementInput,
    ports: AuthorizeAgreementPorts
): Promise<AuthorizeAgreementResult> {
    const db = getDb();
    const [owner] = await db.select().from(agreements).where(eq(agreements.id, input.agreementId));
    if (!owner || owner.customerUserId !== input.via.actorUserId) throw agreementNotFound();
    const verdict = await evaluateAgreementAuthorizationPreflight(input);
    if (!verdict.allowed) {
        const { allowed: _, reason, ...details } = verdict;
        if (reason === 'NEW_PAID_SIGNUPS_FROZEN') throw newPaidSignupsFrozen();
        throw new ServiceError(
            reason === 'AGREEMENT_AMOUNT_OUT_OF_RANGE' ||
                reason === 'AGREEMENT_TOURIST_VIP_REDUNDANT'
                ? ServiceErrorCode.VALIDATION_ERROR
                : ServiceErrorCode.ALREADY_EXISTS,
            reason,
            details,
            reason
        );
    }
    const parsedEmail =
        input.payerEmail === undefined
            ? undefined
            : StartSubscriptionRequestSchema.shape.payerEmail.safeParse(input.payerEmail);
    if (parsedEmail && !parsedEmail.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid payer email');
    }
    const payerEmail = parsedEmail?.data;
    const [pending] = await db
        .select()
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, input.versionId),
                eq(subscriptions.class, 'ACUERDO'),
                eq(subscriptions.status, 'PENDING_AUTHORIZATION')
            )
        );
    const attempt = pending ? await findPendingAttemptById({ subscriptionId: pending.id }) : null;
    if (
        !payerEmail &&
        !(
            pending &&
            isCheckoutPending({
                payer: pending,
                key: attempt?.idempotencyKey ?? null,
                now: ports.clock.now()
            })
        )
    ) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Payer email is required',
            undefined,
            'PAYER_EMAIL_REQUIRED'
        );
    }
    const terms = await agreementModel.findVersionWithLines({ tx: db, versionId: input.versionId });
    if (!terms) throw agreementNotFound();
    const confirmedDeclinedIds = await closeDeclinedAttempts(
        {
            userId: owner.customerUserId,
            verticals: terms.lines.map(({ vertical }) => vertical)
        },
        ports
    );
    const attemptToReplace = await readAgreementAttemptToReplace({ attempt, payerEmail }, ports);
    const claim = await claimAgreementAuthorization({
        agreementId: input.agreementId,
        versionId: input.versionId,
        actorUserId: input.via.actorUserId,
        payerEmail,
        confirmedDeclinedIds,
        attemptToReplace,
        now: ports.clock.now()
    });
    if (claim.replacedAttempt?.providerStatus === 'pending') {
        await cancelReplacedAttempt(
            { replaced: claim.replacedAttempt, customerUserId: owner.customerUserId },
            ports
        );
    }
    let checkoutUrl: string;
    if (claim.decision === 'REUSED') {
        const [key] = await db
            .select()
            .from(idempotencyKeys)
            .where(eq(idempotencyKeys.key, claim.idempotencyKey));
        checkoutUrl = AppliedAuthorizationResultSchema.parse(key?.result).checkoutUrl;
    } else {
        const lang = normalizeAgreementLocale(
            (await partnerApplicationModel.readAccountLocaleByUserId({
                tx: db,
                userId: owner.customerUserId
            })) ?? 'es'
        );
        const result = await authorizePendingSubscription({
            pending: { subscription: claim.payer, idempotencyKey: claim.idempotencyKey },
            provider: ports.provider,
            clock: ports.clock,
            payerEmail: claim.payer.declaredPayerEmail ?? undefined,
            returnUrl: ports.siteUrl,
            returnUrlBuilder: ({ siteUrl }) => buildAgreementReturnUrl({ siteUrl, lang })
        });
        checkoutUrl = result.checkoutUrl;
    }
    return {
        payerSubscriptionId: claim.payer.id,
        checkoutUrl,
        reused: claim.decision === 'REUSED',
        declaredPayerEmailMasked: claim.payer.declaredPayerEmail
            ? maskPayerEmail(claim.payer.declaredPayerEmail)
            : null
    };
}
