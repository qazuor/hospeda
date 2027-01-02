import type { EntityRef as EntityRefValue } from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { Link } from '@tanstack/react-router';
import { EntityRef, EntityRefText } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { ChargeRow } from '../hooks/useCharges';
import { useInsightFormatting } from './insight-format';

/** Exhaustive labels for the charge states accepted on the wire. */
export const chargeStates = {
    CHARGED_BACK: 'admin-billing.insights.charges.states.CHARGED_BACK',
    PAID: 'admin-billing.insights.charges.states.PAID',
    PARTIALLY_REFUNDED: 'admin-billing.insights.charges.states.PARTIALLY_REFUNDED',
    REFUNDED: 'admin-billing.insights.charges.states.REFUNDED',
    RETRYING: 'admin-billing.insights.charges.states.RETRYING',
    PENDING: 'admin-billing.insights.charges.states.PENDING',
    FAILED: 'admin-billing.insights.charges.states.FAILED',
    MANUAL_AWAITING: 'admin-billing.insights.charges.states.MANUAL_AWAITING',
    MANUAL_UNPAID: 'admin-billing.insights.charges.states.MANUAL_UNPAID'
} as const satisfies Record<NonNullable<ChargeRow['state']>, string>;

/** Labels the origin of the charge independently of its payment method. */
export const chargeSources = {
    PROVIDER: 'admin-billing.insights.charges.sources.PROVIDER',
    MANUAL: 'admin-billing.insights.methods.MANUAL'
} as const satisfies Record<ChargeRow['source'], string>;

const methods = {
    CARD: 'admin-billing.insights.methods.CARD',
    MANUAL: 'admin-billing.insights.methods.MANUAL'
} as const satisfies Record<ChargeRow['method'], string>;

const reasons = {
    cc_rejected_bad_filled_card_number: 'cardNumber',
    cc_rejected_bad_filled_date: 'cardDate',
    cc_rejected_bad_filled_other: 'cardData',
    cc_rejected_bad_filled_security_code: 'securityCode',
    cc_rejected_blacklist: 'risk',
    cc_rejected_call_for_authorize: 'authorize',
    cc_rejected_card_disabled: 'disabled',
    cc_rejected_card_error: 'cardError',
    cc_rejected_card_type_not_allowed: 'cardType',
    cc_rejected_duplicated_payment: 'duplicate',
    cc_rejected_high_risk: 'risk',
    cc_rejected_insufficient_amount: 'insufficient',
    cc_rejected_invalid_installments: 'installments',
    cc_rejected_max_attempts: 'attempts',
    cc_rejected_other_reason: 'other',
    cc_rejected_time_out: 'timeout',
    cc_rejected_by_bank: 'bank',
    rejected_by_bank: 'bank',
    rejected_by_regulations: 'regulations'
} as const;

const uuid = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/i;

function visibleText(value: string | null) {
    return value?.trim() && !uuid.test(value) ? value.trim() : null;
}

/** Renders one charge without replacing absent facts with suggested values. */
export function ChargeCells({ row, stale }: { readonly row: ChargeRow; readonly stale: boolean }) {
    const { t } = useTranslations();
    const { date, money, noData } = useInsightFormatting();
    const unallocated =
        row.source === 'MANUAL' && row.amountKind === 'IN_REVIEW' && row.amountMinor === null;
    const amountNotes = {
        CREDITED: undefined,
        EXPECTED: t('admin-billing.insights.charges.expected'),
        IN_REVIEW: undefined, // Review is shown in the status column, not implied to be income.
        UNKNOWN: undefined
    } satisfies Record<ChargeRow['amountKind'], string | undefined>;
    const conceptType = unallocated
        ? t('admin-billing.insights.charges.unallocated')
        : row.source === 'MANUAL'
          ? t('admin-billing.insights.charges.installment')
          : row.subscriptionId
            ? t('admin-billing.insights.charges.subscription')
            : row.addonInstanceId
              ? t('admin-billing.insights.charges.addon')
              : undefined;
    const reasonCode = visibleText(row.reasonCode);
    const reason =
        (row.state === 'RETRYING' || row.state === 'FAILED') && reasonCode
            ? Object.hasOwn(reasons, reasonCode)
                ? t(
                      `admin-billing.insights.charges.reasons.${reasons[reasonCode as keyof typeof reasons]}`
                  )
                : t('admin-billing.insights.charges.unknownReason', { code: reasonCode })
            : undefined;
    const customer: EntityRefValue | undefined =
        (row.customer && {
            type: row.subscriptionId ? 'subscription' : 'user',
            id: row.subscriptionId ?? row.customer.id,
            status: 'ok',
            name: visibleText(row.customer.displayName) ?? visibleText(row.customer.email),
            context: []
        }) ||
        undefined;
    const concept = row.agreementId
        ? t('admin-billing.insights.agreement')
        : visibleText(row.concept);
    return (
        <>
            <td className="p-3">
                {row.undated
                    ? t('admin-billing.insights.charges.unreliableDate')
                    : date(row.creditedAt ?? row.createdAt, MARKET_TIMEZONE)}
                {!row.undated && !row.creditedAt && (
                    <span className="block text-muted-foreground">
                        {t('admin-billing.insights.charges.created')}
                    </span>
                )}
            </td>
            <td className="p-3">
                {customer ? (
                    stale ? (
                        <EntityRefText entity={customer} />
                    ) : (
                        <EntityRef entity={customer} />
                    )
                ) : (
                    t('admin-billing.insights.charges.noCustomer')
                )}
                {row.internal && (
                    <span className="rounded bg-muted px-2 text-sm">
                        {t('admin-billing.insights.internal')}
                    </span>
                )}
            </td>
            <td className="p-3">
                {concept ?? conceptType ?? noData}
                {concept && conceptType && (
                    <span className="block text-muted-foreground">{conceptType}</span>
                )}
                {row.agreementId && !stale && (
                    <Link
                        className="block underline"
                        to={ADMIN_ROUTES.agreements.detail}
                        params={{ agreementId: row.agreementId }}
                    >
                        {t('admin-billing.insights.viewAgreement')}
                    </Link>
                )}
            </td>
            <td className="p-3">
                {unallocated
                    ? t('admin-billing.insights.charges.noAmount')
                    : money(row.amountMinor)}
                {amountNotes[row.amountKind] && (
                    <span className="block text-muted-foreground">
                        {amountNotes[row.amountKind]}
                    </span>
                )}
                {row.refundedMinor > 0 && (
                    <span className="block text-muted-foreground">
                        {t('admin-billing.insights.charges.refunded', {
                            amount: money(row.refundedMinor)
                        })}
                    </span>
                )}
            </td>
            <td className="p-3">
                {row.inReview ? (
                    stale ? (
                        t('admin-billing.insights.charges.inReview')
                    ) : (
                        <Link
                            className="underline"
                            to="/clientes/conciliacion"
                        >
                            {t('admin-billing.insights.charges.inReview')}
                        </Link>
                    )
                ) : row.state ? (
                    t(chargeStates[row.state])
                ) : (
                    noData
                )}
                {reason && <span className="block text-muted-foreground">{reason}</span>}
            </td>
            <td className="p-3">{t(methods[row.method])}</td>
        </>
    );
}
