import type { EmailOutboxRow } from '@repo/db';
import { getLocalDateString } from '@repo/utils';
import {
    ADDON_AUTHORIZATION_EXPIRED_SUBJECT,
    ADDON_CANCELLED_SUBJECT,
    AddonAuthorizationExpired,
    AddonCancelled,
    AgreementArrearsSuspension,
    AgreementGraceStarted,
    AgreementPaidAfterCancellation,
    ARREARS_SUSPENSION_SUBJECT,
    ArrearsSuspension,
    type ArrearsSuspensionOneTimeAddon,
    AttemptCancelledCancel,
    AttemptReplacedCancel,
    CLOSED_SUBSCRIPTION_AUTHORIZATION_CANCEL_SUBJECT,
    ClosedSubscriptionAuthorizationCancel,
    DIRECT_CANCELLATION_SUBJECT,
    DirectCancellation,
    FIRST_CHARGE_DECLINED_CANCEL_SUBJECT,
    FirstChargeDeclinedCancel,
    GRACE_STARTED_SUBJECT,
    GraceStarted,
    PAID_AFTER_CANCELLATION_SUBJECT,
    PAYMENT_CREDITED_SUBJECT,
    PaidAfterCancellation,
    PaymentCredited,
    type PaymentCreditedReferralCta,
    PERMANENT_GRANT_ADDON_CANCEL_SUBJECT,
    PERMANENT_GRANT_CANCEL_SUBJECT,
    PermanentGrantAddonCancel,
    PermanentGrantCancel,
    REVOCATION_CANCEL_SUBJECT,
    RevocationCancel,
    SignupBeforeCancel,
    SignupConfirmed,
    SignupIncomplete,
    SUCCESSION_PREDECESSOR_CANCEL_SUBJECT,
    SUCCESSOR_CUT_CANCEL_SUBJECT,
    SuccessionPredecessorCancel,
    SuccessorCutCancel,
    TOURIST_VIP_INHERITED_CANCEL_SUBJECT,
    TouristVipInheritedCancel
} from '../../templates/billing/index.js';
import { formatCurrency, formatDate } from '../../templates/utils/index.js';
import { buildReceiptUrl, SUBSCRIPTION_PATH } from './account-listing-paths.js';
import {
    agreementNoticeAccountCopy,
    agreementNoticeDate,
    agreementNoticeLines,
    agreementNoticeLocaleOf,
    agreementNoticeSubjectOf,
    agreementNoticeText,
    agreementSuspensionLines
} from './agreement-notice-copy.js';
import { createBillingAddonRenderers } from './billing-addon-renderers.js';
import { createBillingCancellationNoticeRenderers } from './billing-cancellation-notice-renderers.js';
import { createBillingChargebackRenderers } from './billing-chargeback-renderers.js';
import { signupDeclined } from './billing-signup-declined-renderer.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';
import { parseGraceScheduledChange } from './grace-scheduled-change.js';

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function objectPayload(row: EmailOutboxRow): Record<string, unknown> {
    const payload: unknown = row.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('El payload del aviso de alta no es válido');
    }
    return payload as Record<string, unknown>;
}

function confirmed(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (
        typeof data.subscriptionId !== 'string' ||
        typeof data.vertical !== 'string' ||
        typeof data.planName !== 'string'
    )
        throw new TypeError('Faltan datos requeridos del aviso de alta');
    // Rows queued before HOS-1993 carry no payment facts: they render as "still processing".
    const payment = isRecord(data.firstPayment) ? data.firstPayment : null;
    if (
        payment &&
        (typeof payment.amountMinor !== 'number' ||
            !Number.isInteger(payment.amountMinor) ||
            payment.amountMinor < 0 ||
            typeof payment.currency !== 'string')
    )
        throw new TypeError('El pago del aviso de alta no es válido');
    const nextChargeDate =
        typeof data.nextChargeDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.nextChargeDate)
            ? formatDate({ dateString: data.nextChargeDate })
            : null;
    return {
        subject: 'Tu suscripción está activa',
        react: (
            <SignupConfirmed
                planName={data.planName}
                firstPaymentAmount={
                    payment
                        ? formatCurrency({
                              amount: payment.amountMinor as number,
                              currency: payment.currency as string
                          })
                        : null
                }
                nextChargeDate={nextChargeDate}
            />
        )
    };
}

function beforeCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación');
    return { subject: 'Tu autorización pendiente venció', react: <SignupBeforeCancel /> };
}

function attemptReplacedCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación');
    return {
        subject: 'Reemplazamos tu intento anterior',
        react: <AttemptReplacedCancel />
    };
}

function attemptCancelledCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación');
    return {
        subject: 'Cancelamos tu intento pendiente',
        react: <AttemptCancelledCancel />
    };
}

function touristVipInheritedCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación de Turista VIP');
    return { subject: TOURIST_VIP_INHERITED_CANCEL_SUBJECT, react: <TouristVipInheritedCancel /> };
}

function addonCancelled(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación del addon');
    return { subject: ADDON_CANCELLED_SUBJECT, react: <AddonCancelled /> };
}

function addonAuthorizationExpired(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de autorización del addon');
    return {
        subject: ADDON_AUTHORIZATION_EXPIRED_SUBJECT,
        react: <AddonAuthorizationExpired />
    };
}

function firstChargeDeclinedCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError(
            'Faltan datos requeridos del aviso de cancelación por primer cobro rechazado'
        );
    return { subject: FIRST_CHARGE_DECLINED_CANCEL_SUBJECT, react: <FirstChargeDeclinedCancel /> };
}

function revocationCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación por revocación');
    return { subject: REVOCATION_CANCEL_SUBJECT, react: <RevocationCancel /> };
}

function permanentGrantCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError(
            'Faltan datos requeridos del aviso de cancelación por grant permanente'
        );
    return { subject: PERMANENT_GRANT_CANCEL_SUBJECT, react: <PermanentGrantCancel /> };
}

function permanentGrantAddonCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cancelación del addon por grant');
    return { subject: PERMANENT_GRANT_ADDON_CANCEL_SUBJECT, react: <PermanentGrantAddonCancel /> };
}

function directCancellation(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de baja directa');
    return { subject: DIRECT_CANCELLATION_SUBJECT, react: <DirectCancellation /> };
}

function successionPredecessorCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de cambio de plan');
    return {
        subject: SUCCESSION_PREDECESSOR_CANCEL_SUBJECT,
        react: <SuccessionPredecessorCancel />
    };
}

function successorCutCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError('Faltan datos requeridos del aviso de corte de la sucesión');
    return { subject: SUCCESSOR_CUT_CANCEL_SUBJECT, react: <SuccessorCutCancel /> };
}

function closedSubscriptionAuthorizationCancel(row: EmailOutboxRow) {
    const data = objectPayload(row);
    if (typeof data.subscriptionId !== 'string')
        throw new TypeError(
            'Faltan datos requeridos del aviso de cancelación de una autorización que seguía activa'
        );
    return {
        subject: CLOSED_SUBSCRIPTION_AUTHORIZATION_CANCEL_SUBJECT,
        react: <ClosedSubscriptionAuthorizationCancel />
    };
}

function incomplete(row: EmailOutboxRow, subscriptionUrl: string) {
    const data = objectPayload(row);
    if (
        typeof data.subscriptionId !== 'string' ||
        typeof data.vertical !== 'string' ||
        typeof data.paymentMethod !== 'string' ||
        (data.windowEndsAt !== null && typeof data.windowEndsAt !== 'string') ||
        (data.closedCourtesyMonths !== null && typeof data.closedCourtesyMonths !== 'number')
    )
        throw new TypeError('Faltan datos requeridos del aviso de alta incompleta');
    return {
        subject: 'Tu alta quedó sin completarse',
        react: (
            <SignupIncomplete
                vertical={data.vertical}
                closedCourtesyMonths={data.closedCourtesyMonths}
                actionUrl={subscriptionUrl}
            />
        )
    };
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneTimeAddonsOf(value: unknown): readonly ArrearsSuspensionOneTimeAddon[] | null {
    if (!Array.isArray(value)) return null;
    const addons: ArrearsSuspensionOneTimeAddon[] = [];
    for (const item of value) {
        if (!isRecord(item)) return null;
        const { name, remainingDays } = item;
        if (
            typeof name !== 'string' ||
            typeof remainingDays !== 'number' ||
            !Number.isInteger(remainingDays) ||
            remainingDays < 1
        )
            return null;
        addons.push({ name, remainingDays });
    }
    return addons;
}

function arrearsSuspension(row: EmailOutboxRow, subscriptionUrl: string) {
    const data = objectPayload(row);
    if ('agreement' in data) {
        const subjectData = agreementNoticeSubjectOf(data);
        const locale = agreementNoticeLocaleOf(data.locale);
        if (
            typeof data.subscriptionId !== 'string' ||
            (data.paymentMethod !== 'CARD' && data.paymentMethod !== 'MANUAL')
        )
            throw new TypeError('Faltan datos requeridos del aviso de suspensión');
        const values = { tradeName: subjectData.agreement.tradeName };
        const subject = agreementNoticeText({
            locale,
            key: 'arrearsSuspension.agreement.subject',
            values
        });
        return {
            subject,
            react: (
                <AgreementArrearsSuspension
                    locale={locale}
                    subject={subject}
                    heading={agreementNoticeText({
                        locale,
                        key: 'arrearsSuspension.agreement.heading'
                    })}
                    paragraphs={[
                        agreementNoticeText({
                            locale,
                            key: `arrearsSuspension.agreement.${data.paymentMethod === 'CARD' ? 'card' : 'manual'}`,
                            values
                        })
                    ]}
                    lines={agreementSuspensionLines({ locale, value: data.agreement })}
                    accountUnclaimed={subjectData.accountUnclaimed}
                    accountUrl={subscriptionUrl.replace('/es/', `/${locale}/`)}
                    {...agreementNoticeAccountCopy(locale)}
                />
            )
        };
    }
    const oneTimeAddons = oneTimeAddonsOf(data.oneTimeAddons);
    if (
        typeof data.subscriptionId !== 'string' ||
        typeof data.vertical !== 'string' ||
        (data.paymentMethod !== 'CARD' && data.paymentMethod !== 'MANUAL') ||
        typeof data.touristVipLost !== 'boolean' ||
        typeof data.promoLost !== 'boolean' ||
        oneTimeAddons === null
    )
        throw new TypeError('Faltan datos requeridos del aviso de suspensión');
    return {
        subject: ARREARS_SUSPENSION_SUBJECT,
        react: (
            <ArrearsSuspension
                vertical={data.vertical}
                paymentMethod={data.paymentMethod}
                touristVipLost={data.touristVipLost}
                oneTimeAddons={oneTimeAddons}
                promoLost={data.promoLost}
                actionUrl={subscriptionUrl}
            />
        )
    };
}

function graceStarted(row: EmailOutboxRow, subscriptionUrl: string) {
    const data = objectPayload(row);
    const graceEndsAt =
        typeof data.graceEndsAt === 'string' && ISO_INSTANT.test(data.graceEndsAt)
            ? new Date(data.graceEndsAt)
            : null;
    if ('agreement' in data) {
        const subjectData = agreementNoticeSubjectOf(data);
        const locale = agreementNoticeLocaleOf(data.locale);
        if (
            typeof data.subscriptionId !== 'string' ||
            !graceEndsAt ||
            Number.isNaN(graceEndsAt.getTime())
        )
            throw new TypeError('Faltan datos requeridos del aviso de inicio del grace');
        const values = {
            tradeName: subjectData.agreement.tradeName,
            date: agreementNoticeDate({
                locale,
                value: getLocalDateString({ instant: graceEndsAt })
            })
        };
        const subject = agreementNoticeText({
            locale,
            key: 'graceStarted.agreement.subject',
            values
        });
        return {
            subject,
            react: (
                <AgreementGraceStarted
                    locale={locale}
                    subject={subject}
                    heading={agreementNoticeText({
                        locale,
                        key: 'graceStarted.agreement.heading'
                    })}
                    paragraphs={[
                        agreementNoticeText({
                            locale,
                            key: 'graceStarted.agreement.body',
                            values
                        })
                    ]}
                    lines={agreementNoticeLines({ locale, subject: subjectData })}
                    accountUnclaimed={subjectData.accountUnclaimed}
                    accountUrl={subscriptionUrl.replace('/es/', `/${locale}/`)}
                    {...agreementNoticeAccountCopy(locale)}
                />
            )
        };
    }
    if (
        typeof data.subscriptionId !== 'string' ||
        data.subscriptionId.trim() === '' ||
        typeof data.vertical !== 'string' ||
        data.vertical.trim() === '' ||
        !graceEndsAt ||
        Number.isNaN(graceEndsAt.getTime()) ||
        (data.planChangePending !== undefined && typeof data.planChangePending !== 'boolean')
    )
        throw new TypeError('Faltan datos requeridos del aviso de inicio del grace');
    const graceEndDate = formatDate({ dateString: getLocalDateString({ instant: graceEndsAt }) });
    const scheduledChange = parseGraceScheduledChange({
        value: data.scheduledChange,
        errorMessage: 'Faltan datos requeridos del aviso de inicio del grace'
    });
    return {
        subject: GRACE_STARTED_SUBJECT,
        react: (
            <GraceStarted
                vertical={data.vertical}
                graceEndDate={graceEndDate}
                subscriptionUrl={subscriptionUrl}
                planChangePending={data.planChangePending === true}
                scheduledChange={scheduledChange}
            />
        )
    };
}

function paidAfterCancellation(row: EmailOutboxRow, subscriptionUrl: string) {
    const data = objectPayload(row);
    const instant =
        typeof data.serviceEndsAt === 'string' && ISO_INSTANT.test(data.serviceEndsAt)
            ? new Date(data.serviceEndsAt)
            : null;
    if ('agreement' in data) {
        const subjectData = agreementNoticeSubjectOf(data);
        const locale = agreementNoticeLocaleOf(data.locale);
        if (
            typeof data.subscriptionId !== 'string' ||
            !instant ||
            Number.isNaN(instant.getTime()) ||
            typeof data.recurringAddonsCut !== 'boolean'
        )
            throw new TypeError('Faltan datos requeridos del aviso de pago tras la cancelación');
        const values = {
            tradeName: subjectData.agreement.tradeName,
            date: agreementNoticeDate({
                locale,
                value: getLocalDateString({ instant })
            })
        };
        const subject = agreementNoticeText({
            locale,
            key: 'paidAfterCancellation.agreement.subject',
            values
        });
        return {
            subject,
            react: (
                <AgreementPaidAfterCancellation
                    locale={locale}
                    subject={subject}
                    heading={agreementNoticeText({
                        locale,
                        key: 'paidAfterCancellation.agreement.heading'
                    })}
                    paragraphs={[
                        agreementNoticeText({
                            locale,
                            key: 'paidAfterCancellation.agreement.body',
                            values
                        })
                    ]}
                    lines={agreementNoticeLines({ locale, subject: subjectData })}
                    accountUnclaimed={subjectData.accountUnclaimed}
                    accountUrl={subscriptionUrl.replace('/es/', `/${locale}/`)}
                    {...agreementNoticeAccountCopy(locale)}
                />
            )
        };
    }
    if (
        typeof data.subscriptionId !== 'string' ||
        data.subscriptionId.trim() === '' ||
        typeof data.vertical !== 'string' ||
        data.vertical.trim() === '' ||
        !instant ||
        Number.isNaN(instant.getTime()) ||
        typeof data.recurringAddonsCut !== 'boolean'
    )
        throw new TypeError('Faltan datos requeridos del aviso de pago tras la cancelación');
    const serviceEndDate = formatDate({ dateString: getLocalDateString({ instant }) });
    return {
        subject: PAID_AFTER_CANCELLATION_SUBJECT,
        react: (
            <PaidAfterCancellation
                vertical={data.vertical}
                serviceEndDate={serviceEndDate}
                recurringAddonsCut={data.recurringAddonsCut}
                subscriptionUrl={subscriptionUrl}
            />
        )
    };
}

/**
 * Mints one receipt access token at DISPATCH time (HOS-2765): `render` runs per send
 * attempt, after the recipient and suppression checks and before the transport, so
 * the raw token lives in memory and in the rendered mail only. It is never part of
 * the stored outbox payload, which the queue keeps after delivery.
 *
 * Retries: every attempt mints its own token and never revokes the earlier ones. A
 * retry after an ambiguous provider answer (the mail may have arrived) therefore
 * cannot invalidate a link the recipient already holds. Tokens of attempts that never
 * reached anyone just expire with the rest.
 */
export type ReceiptAccessTokenIssuer = (input: {
    readonly receiptId: string;
    readonly userId: string;
}) => Promise<{ readonly token: string }>;

/**
 * Reads the referral program for the credited-payment receipt's call to action (HOS-3101).
 * Resolves `null` while the program is disabled, so the receipt carries no invitation.
 */
export type ReferralProgramReader = () => Promise<{ readonly rewardMonths: number } | null>;

/**
 * The receipt's referral call to action, or `null`. A failing reader never costs the
 * payer their receipt: the invitation is dropped instead.
 */
async function readReferralCta(input: {
    readonly siteUrl: string;
    readonly readReferralProgram: ReferralProgramReader | undefined;
}): Promise<PaymentCreditedReferralCta | null> {
    if (!input.readReferralProgram) return null;
    try {
        const program = await input.readReferralProgram();
        return program
            ? { baseUrl: input.siteUrl.replace(/\/$/, ''), rewardMonths: program.rewardMonths }
            : null;
    } catch {
        return null;
    }
}

async function paymentCredited(
    row: EmailOutboxRow,
    siteUrl: string,
    issueReceiptAccessToken: ReceiptAccessTokenIssuer | undefined,
    readReferralProgram: ReferralProgramReader | undefined
) {
    const data = objectPayload(row);
    const hasSubscription =
        Object.hasOwn(data, 'subscriptionId') &&
        (typeof data.subscriptionId === 'string' || data.subscriptionId === null);
    const hasAddon =
        Object.hasOwn(data, 'addonInstanceId') &&
        typeof data.addonInstanceId === 'string' &&
        data.addonInstanceId.trim() !== '';
    if (
        typeof data.paymentId !== 'string' ||
        data.paymentId.trim() === '' ||
        typeof data.currency !== 'string' ||
        data.currency.trim() === '' ||
        typeof data.receiptId !== 'string' ||
        data.receiptId.trim() === '' ||
        typeof data.amountMinor !== 'number' ||
        !Number.isInteger(data.amountMinor) ||
        data.amountMinor < 0 ||
        typeof data.receiptNumber !== 'number' ||
        !Number.isInteger(data.receiptNumber) ||
        data.receiptNumber <= 0 ||
        Number(hasSubscription) + Number(hasAddon) !== 1 ||
        (hasSubscription &&
            typeof data.subscriptionId === 'string' &&
            data.subscriptionId.trim() === '')
    )
        throw new TypeError('Faltan datos requeridos del aviso de pago acreditado');
    const creditedDate = formatDate({ dateString: getLocalDateString({ instant: row.createdAt }) });
    // Without an issuer or a recipient account the link is the plain one, which asks for
    // the login: a notice never goes out with a broken button.
    const issued =
        issueReceiptAccessToken && row.recipientUserId
            ? await issueReceiptAccessToken({
                  receiptId: data.receiptId,
                  userId: row.recipientUserId
              })
            : null;
    // Only a subscription receipt invites: an add-on payment belongs to a subscriber too,
    // but the invitation is about the plan, and one line per mail keeps the receipt a receipt.
    const referralCta = hasSubscription
        ? await readReferralCta({ siteUrl, readReferralProgram })
        : null;
    return {
        subject: PAYMENT_CREDITED_SUBJECT,
        react: (
            <PaymentCredited
                referralCta={referralCta}
                amount={formatCurrency({ amount: data.amountMinor, currency: data.currency })}
                receiptNumber={data.receiptNumber}
                creditedDate={creditedDate}
                planName={typeof data.planName === 'string' ? data.planName : null}
                receiptUrl={buildReceiptUrl({
                    siteUrl,
                    receiptId: data.receiptId,
                    token: issued?.token ?? null
                })}
            />
        )
    };
}

/**
 * Renderers for the notices emitted by the subscription signup flow, plus S6's
 * chargeback suspension notice (AC:B7:10), and the
 * arrears suspension notice of S6 (AC:B7:30) and the notice that precedes the
 * cancellation of an inherited Tourist VIP by S2's and S7's clause (AC:B7:31), the
 * notice that precedes cancelling an orphaned addon's preapproval (A5, AC:B5:27), and the
 * before-cancel notices of HOS-1683, plus S16 signup decline, S4 grace start and P1 credited payment (HOS-1675); HOS-1618 adds AC:B13a:5 branches to signup-declined. Each kind has no default: a declined first charge
 * (S16/S1), a revocation (S36), a live authorization on a closed row (REJECTION_REVIVED) and
 * a scheduled cancellation (S11/S12) and the paid-after-cancellation notice (AC:B13a:17).
 * `billing.before-cancel` is S3's alone.
 */
export function createBillingSignupRenderers(input: {
    readonly siteUrl: string;
    /** Mints the «Ver recibo» token per send attempt (HOS-2765); absent means a login link. */
    readonly issueReceiptAccessToken?: ReceiptAccessTokenIssuer;
    /** Reads the referral program for the receipt's invitation (HOS-3101); absent means no invitation. */
    readonly readReferralProgram?: ReferralProgramReader;
}): Readonly<Record<string, OutboxMailRenderer>> {
    const subscriptionUrl = `${input.siteUrl.replace(/\/$/, '')}${SUBSCRIPTION_PATH}`;
    return {
        ...createBillingAddonRenderers(),
        ...createBillingChargebackRenderers({ subscriptionUrl }),
        ...createBillingCancellationNoticeRenderers({ subscriptionUrl }),
        'billing.signup-declined': ({ row }) =>
            signupDeclined({ data: objectPayload(row), subscriptionUrl }),
        'billing.grace-started': ({ row }) => graceStarted(row, subscriptionUrl),
        'billing.paid-after-cancellation': ({ row }) => paidAfterCancellation(row, subscriptionUrl),
        'billing.payment-credited': ({ row }) =>
            paymentCredited(
                row,
                input.siteUrl,
                input.issueReceiptAccessToken,
                input.readReferralProgram
            ),
        'billing.signup-confirmed': ({ row }) => confirmed(row),
        'billing.before-cancel': ({ row }) => beforeCancel(row),
        'billing.attempt-replaced-cancel': ({ row }) => attemptReplacedCancel(row),
        'billing.attempt-cancelled-cancel': ({ row }) => attemptCancelledCancel(row),
        'billing.signup-incomplete': ({ row }) => incomplete(row, subscriptionUrl),
        'billing.arrears-suspension': ({ row }) => arrearsSuspension(row, subscriptionUrl),
        'billing.tourist-vip-inherited-cancel': ({ row }) => touristVipInheritedCancel(row),
        'billing.addon-cancelled': ({ row }) => addonCancelled(row),
        'billing.addon-authorization-expired-cancel': ({ row }) => addonAuthorizationExpired(row),
        'billing.first-charge-declined-cancel': ({ row }) => firstChargeDeclinedCancel(row),
        'billing.revocation-cancel': ({ row }) => revocationCancel(row),
        'billing.permanent-grant-cancel': ({ row }) => permanentGrantCancel(row),
        'billing.permanent-grant-addon-cancel': ({ row }) => permanentGrantAddonCancel(row),
        'billing.closed-subscription-authorization-cancel': ({ row }) =>
            closedSubscriptionAuthorizationCancel(row),
        'billing.direct-cancellation': ({ row }) => directCancellation(row),
        'billing.succession-predecessor-cancel': ({ row }) => successionPredecessorCancel(row),
        'billing.successor-cut-cancel': ({ row }) => successorCutCancel(row)
    };
}
