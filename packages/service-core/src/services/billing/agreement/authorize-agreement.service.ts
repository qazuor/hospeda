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
import {
    type AgreementLinkAccess,
    readLiveAgreementLink,
    refuseOnAgreementLink
} from './authorize-agreement-link';
import {
    type AgreementAuthorizationClaim,
    claimAgreementAuthorization
} from './claim-agreement-authorization';
import { evaluateAgreementAuthorizationPreflight } from './evaluate-agreement-authorize';
import {
    type AgreementAttemptToReplace,
    readAgreementAttemptToReplace
} from './read-agreement-attempt-to-replace';
import { isCheckoutPending, maskPayerEmail } from './resolve-agreement-payer-reuse';

const logger = createLogger('authorize-agreement');

/** Session authorization input; the account, never a request URL, selects the return locale. */
export interface AuthorizeAgreementSessionInput {
    readonly agreementId: string;
    readonly versionId: string;
    readonly via: { readonly kind: 'SESSION'; readonly actorUserId: string };
    readonly payerEmail?: string;
}

/** Link authorization input: agreement, version, customer and locale all come from the token. */
export interface AuthorizeAgreementLinkInput {
    /** Never on a link: the token is the only source, so the two paths cannot be mixed. */
    readonly agreementId?: never;
    readonly versionId?: never;
    readonly via: { readonly kind: 'LINK'; readonly token: string };
    readonly payerEmail?: string;
}

/** The two ways into an authorization. */
export type AuthorizeAgreementInput = AuthorizeAgreementSessionInput | AuthorizeAgreementLinkInput;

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

/** Link response: whoever holds a link learns nothing about the customer (D21, AC-4.5). */
export interface AuthorizeAgreementLinkResult {
    readonly checkoutUrl: string;
    readonly reused: boolean;
}

/** The path is chosen by `via.kind` alone, never by which other fields happen to be there. */
function isSessionInput(input: AuthorizeAgreementInput): input is AuthorizeAgreementSessionInput {
    return input.via.kind === 'SESSION';
}

/** Who authorizes what, resolved from the session input or from the link. */
interface AuthorizationSubject {
    readonly agreementId: string;
    readonly versionId: string;
    readonly customerUserId: string;
    /** Only on the LINK path, with the locale its link page speaks. */
    readonly link?: AgreementLinkAccess & { readonly locale: string };
}

/**
 * Resolves the subject. A session must own the agreement; a link must be alive (rows 1 to 6),
 * which is checked here, before anything that could reach the provider (AC-4.17).
 */
async function readSubject(
    input: AuthorizeAgreementInput,
    ports: AuthorizeAgreementPorts
): Promise<AuthorizationSubject> {
    let agreementId: string;
    let versionId: string;
    let link: AuthorizationSubject['link'];
    if (isSessionInput(input)) {
        ({ agreementId, versionId } = input);
    } else {
        const access = { token: input.via.token, now: () => ports.clock.now() };
        const target = await readLiveAgreementLink({ link: access });
        ({ agreementId, versionId } = target);
        link = { ...access, locale: target.locale };
    }
    const [owner] = await getDb().select().from(agreements).where(eq(agreements.id, agreementId));
    if (!owner || (isSessionInput(input) && owner.customerUserId !== input.via.actorUserId))
        throw agreementNotFound();
    return {
        agreementId,
        versionId,
        customerUserId: owner.customerUserId,
        ...(link ? { link } : {})
    };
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
 * Everything up to the committed claim: the unlocked refusals, the two provider pre-passes
 * (2b then 2c) and the atomic claim.
 */
async function claimForSubject(
    subject: AuthorizationSubject,
    requestedEmail: string | undefined,
    ports: AuthorizeAgreementPorts
): Promise<AgreementAuthorizationClaim> {
    const db = getDb();
    const verdict = await evaluateAgreementAuthorizationPreflight(subject);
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
        requestedEmail === undefined
            ? undefined
            : StartSubscriptionRequestSchema.shape.payerEmail.safeParse(requestedEmail);
    if (parsedEmail && !parsedEmail.success) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid payer email');
    }
    const payerEmail = parsedEmail?.data;
    const [pending] = await db
        .select()
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, subject.versionId),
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
    const terms = await agreementModel.findVersionWithLines({
        tx: db,
        versionId: subject.versionId
    });
    if (!terms) throw agreementNotFound();
    const confirmedDeclinedIds = await closeDeclinedAttempts(
        {
            userId: subject.customerUserId,
            verticals: terms.lines.map(({ vertical }) => vertical)
        },
        ports
    );
    const attemptToReplace = await readAgreementAttemptToReplace({ attempt, payerEmail }, ports);
    return claimAgreementAuthorization({
        agreementId: subject.agreementId,
        versionId: subject.versionId,
        actorUserId: subject.customerUserId,
        ...(subject.link ? { link: subject.link } : {}),
        payerEmail,
        confirmedDeclinedIds,
        attemptToReplace,
        now: ports.clock.now()
    });
}

/**
 * Authorize an offered CARD agreement, from My account or from its signed link. Unlocked
 * refusals and declined-provider closing precede the atomic claim; the provider creation runs
 * only after that claim has committed. A dead link never reaches the provider.
 */
export function authorizeAgreement(
    input: AuthorizeAgreementSessionInput,
    ports: AuthorizeAgreementPorts
): Promise<AuthorizeAgreementResult>;
export function authorizeAgreement(
    input: AuthorizeAgreementLinkInput,
    ports: AuthorizeAgreementPorts
): Promise<AuthorizeAgreementLinkResult>;
export async function authorizeAgreement(
    input: AuthorizeAgreementInput,
    ports: AuthorizeAgreementPorts
): Promise<AuthorizeAgreementResult | AuthorizeAgreementLinkResult> {
    const subject = await readSubject(input, ports);
    let claim: AgreementAuthorizationClaim;
    try {
        claim = await claimForSubject(subject, input.payerEmail, ports);
    } catch (error) {
        if (subject.link) return refuseOnAgreementLink({ error, link: subject.link });
        throw error;
    }
    if (claim.replacedAttempt?.providerStatus === 'pending') {
        await cancelReplacedAttempt(
            { replaced: claim.replacedAttempt, customerUserId: subject.customerUserId },
            ports
        );
    }
    let checkoutUrl: string;
    if (claim.decision === 'REUSED') {
        const [key] = await getDb()
            .select()
            .from(idempotencyKeys)
            .where(eq(idempotencyKeys.key, claim.idempotencyKey));
        checkoutUrl = AppliedAuthorizationResultSchema.parse(key?.result).checkoutUrl;
    } else {
        const lang = normalizeAgreementLocale(
            subject.link?.locale ??
                (await partnerApplicationModel.readAccountLocaleByUserId({
                    tx: getDb(),
                    userId: subject.customerUserId
                })) ??
                'es'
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
    const reused = claim.decision === 'REUSED';
    if (subject.link) return { checkoutUrl, reused };
    return {
        payerSubscriptionId: claim.payer.id,
        checkoutUrl,
        reused,
        declaredPayerEmailMasked: claim.payer.declaredPayerEmail
            ? maskPayerEmail(claim.payer.declaredPayerEmail)
            : null
    };
}
