import type { ReactNode } from 'react';
import { type AgreedPlanEntry, resolveAgreedPlanView } from '@/lib/billing/agreed-plan-view';
import { formatDate, formatPrice } from '@/lib/format-utils';
import { createT, type SupportedLocale } from '@/lib/i18n';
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
    const headingId = `agreement-${entry.agreementId}`;
    return (
        <article
            className={styles.card}
            aria-labelledby={headingId}
            data-state={state}
        >
            <h3 id={headingId}>
                {t('billing.agreements.summary.title')}: {entry.tradeName}
            </h3>
            <p>{t(`billing.agreements.card.${state}`)}</p>
            <ul className={styles.lines}>
                {entry.version.lines.map((line) => (
                    <li key={line.vertical}>
                        <strong>
                            {t(`billing.checkout.signup.vertical.${line.vertical}`)}:{' '}
                            {line.planName}
                        </strong>
                        {line.complements.length > 0 && (
                            <>
                                <p>{t('billing.agreements.terms.complements')}</p>
                                <ul>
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
                <>
                    <h4>{t('billing.agreements.terms.items')}</h4>
                    <ul>
                        {entry.version.items.map((item, index) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: Immutable version items have no IDs and may repeat; order is part of the saved terms.
                            <li key={`${index}-${item}`}>{item}</li>
                        ))}
                    </ul>
                </>
            )}
            {state !== 'MANUAL_OFFER_EXPIRED' && <p>{money(entry.version.amountMinor)}</p>}
            <p>
                {t(`billing.common.${entry.version.cycle}`)} ·{' '}
                {t(`billing.agreements.summary.${entry.version.paymentMethod}`)}
            </p>
            {entry.pendingVersion && (
                <p>
                    {t('billing.agreements.card.PENDING_PRICE')}:{' '}
                    {money(entry.pendingVersion.amountMinor)}
                </p>
            )}
            {blocked && (
                <div>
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
                        <ul>
                            {blocked.blockingVerticals.map((vertical) => (
                                <li key={vertical}>
                                    {t(`billing.checkout.signup.vertical.${vertical}`)}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
            {children}
        </article>
    );
}
