import type { ReactNode } from 'react';
import { type AgreedPlanEntry, resolveAgreedPlanView } from '@/lib/billing/agreed-plan-view';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import { formatDate, formatPrice } from '@/lib/format-utils';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { PlanSummary, StatusPill } from '../ui';
import styles from './AgreedPlanCard.module.css';

/** Read-only agreement contents, shared by all account card states. */
export function AgreedPlanSummary({
    entry,
    locale,
    children
}: {
    readonly entry: AgreedPlanEntry;
    readonly locale: SupportedLocale;
    readonly children?: ReactNode;
}) {
    const t = createT(locale);
    const state = resolveAgreedPlanView(entry);
    const blocked = entry.authorize?.allowed === false ? entry.authorize : null;
    const money = (amount: number) =>
        formatPrice({
            amount: amount / 100,
            currency: entry.version.currency,
            locale,
            showDecimals: true
        });
    return (
        <div
            className={styles.card}
            data-state={state}
        >
            <PlanSummary
                name={entry.tradeName}
                variant="feature"
                status={
                    <StatusPill
                        tone="neutral"
                        className={styles.status}
                    >
                        {t(`billing.agreements.card.${state}`)}
                    </StatusPill>
                }
                priceLabel={t('account.subscription.mine.facts.price')}
                price={
                    state === 'MANUAL_OFFER_EXPIRED' || state === 'OFFER_EXPIRED'
                        ? undefined
                        : money(entry.version.amountMinor)
                }
                scope={`${t(`billing.common.${entry.version.cycle}`)} · ${t(`billing.agreements.summary.${entry.version.paymentMethod}`)}`}
            >
                <div className={styles.blocks}>
                    <ul className={styles.lines}>
                        {entry.version.lines.map((line) => (
                            <li key={line.vertical}>
                                <strong>
                                    {t(
                                        resolveMySubscriptionVerticalLabelKey({
                                            vertical: line.vertical
                                        })
                                    )}
                                    : {line.planName}
                                </strong>
                                {line.complements.length > 0 && (
                                    <>
                                        <p>{t('billing.agreements.terms.complements')}</p>
                                        <ul className={styles.list}>
                                            {line.complements.map((item) => (
                                                <li key={item.slug}>
                                                    {item.name}
                                                    {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                                                </li>
                                            ))}
                                        </ul>
                                    </>
                                )}
                            </li>
                        ))}
                    </ul>
                    {entry.version.items.length > 0 && (
                        <div className={styles.details}>
                            <h4>{t('billing.agreements.terms.items')}</h4>
                            <ul className={styles.list}>
                                {entry.version.items.map((item, index) => (
                                    // biome-ignore lint/suspicious/noArrayIndexKey: Immutable version items have no IDs and may repeat; order is part of the saved terms.
                                    <li key={`${index}-${item}`}>{item}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {entry.pendingVersion && (
                        <p>
                            {t('billing.agreements.card.PENDING_PRICE')}:{' '}
                            {money(entry.pendingVersion.amountMinor)}
                        </p>
                    )}
                    {entry.status === 'OFFERED' && entry.responseState === 'WAITING_FOR_TITLES' && (
                        <p>{t('billing.agreements.summary.waitingGap')}</p>
                    )}
                    {blocked && (
                        <div className={styles.details}>
                            <p>{t(`billing.agreements.blocked.${blocked.reason}`)}</p>
                            {blocked.availableAfter && (
                                <p>
                                    {t('billing.agreements.summary.availableAfter', undefined, {
                                        date: formatDate({
                                            date: blocked.availableAfter,
                                            locale,
                                            options: {
                                                dateStyle: 'long',
                                                timeZone: 'America/Argentina/Buenos_Aires'
                                            }
                                        })
                                    })}
                                </p>
                            )}
                            {blocked.blockingVerticals && (
                                <ul className={styles.list}>
                                    {blocked.blockingVerticals.map((vertical) => (
                                        <li key={vertical}>
                                            {t(resolveMySubscriptionVerticalLabelKey({ vertical }))}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    )}
                    {children}
                </div>
            </PlanSummary>
        </div>
    );
}
