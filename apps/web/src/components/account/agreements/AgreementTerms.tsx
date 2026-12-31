import type { AgreementItems, AgreementLineSummary } from '@repo/schemas';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import { createT, type SupportedLocale } from '@/lib/i18n';
import styles from './AgreedPlanCard.module.css';

/**
 * Lines (with their complements by customer-facing name) and free items of an agreement
 * version, shared by the account card and the signed-link page (AC-14.9, AC-14.11).
 */
export function AgreementTerms({
    lines,
    items,
    locale
}: {
    readonly lines: readonly AgreementLineSummary[];
    readonly items: AgreementItems;
    readonly locale: SupportedLocale;
}) {
    const t = createT(locale);
    return (
        <>
            <ul className={styles.lines}>
                {lines.map((line) => (
                    <li key={line.vertical}>
                        <strong>
                            {t(resolveMySubscriptionVerticalLabelKey({ vertical: line.vertical }))}:{' '}
                            {line.planName}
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
            {items.length > 0 && (
                <div className={styles.details}>
                    <h4>{t('billing.agreements.terms.items')}</h4>
                    <ul className={styles.list}>
                        {items.map((item, index) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: Immutable version items have no IDs and may repeat; order is part of the saved terms.
                            <li key={`${index}-${item}`}>{item}</li>
                        ))}
                    </ul>
                </div>
            )}
        </>
    );
}
