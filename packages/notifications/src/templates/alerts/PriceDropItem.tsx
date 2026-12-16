import { Section, Text } from '@react-email/components';
import { Button, EMAIL_TINTED_BOX_CLASS } from '@repo/email';
import type { ExperienceDigestCopy, PriceDropMatch } from '../../types/alert.types.js';
import { formatCurrency } from '../utils/index.js';
import { ALERT_DIGEST_SITE_BASE_URL } from './constants.js';

/**
 * Props for {@link PriceDropItem}.
 */
export interface PriceDropItemProps {
    /** The price-drop match to render as a single row. */
    item: PriceDropMatch;
    locale?: string;
    experienceCopy?: ExperienceDigestCopy;
}

/**
 * Single price-drop row inside {@link AlertDigestEmail}'s price-drop
 * section: accommodation name, previous vs current price, drop percentage,
 * and a CTA link to the accommodation detail page.
 *
 * `item.currency` defaults to `'ARS'` when unset (mirrors the platform-wide
 * default currency, since `PriceDropEvaluatorService` may omit it when the
 * accommodation's price JSONB has no `currency` field).
 *
 * @param props - The price-drop match to render
 *
 * @example
 * ```tsx
 * <PriceDropItem item={{
 *   alertId: 'a1', userId: 'u1', accommodationId: 'acc1',
 *   accommodationSlug: 'cabana-del-rio', accommodationName: 'Cabaña del Río',
 *   basePriceSnapshot: 500000, currentPrice: 425000, dropPercent: 15,
 *   currency: 'ARS'
 * }} />
 * ```
 */
export function PriceDropItem({ item, locale = 'es', experienceCopy }: PriceDropItemProps) {
    const isExperience = item.listingType === 'experience';
    const currency = item.currency ?? 'ARS';
    const money = (amount: number) =>
        isExperience
            ? new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount / 100)
            : formatCurrency({ amount, currency });
    const previousPrice = money(item.basePriceSnapshot);
    const currentPrice = money(item.currentPrice);
    const ctaUrl = isExperience
        ? `${ALERT_DIGEST_SITE_BASE_URL}/${locale}/experiencias/${encodeURIComponent(item.experienceSlug)}/`
        : `${ALERT_DIGEST_SITE_BASE_URL}/alojamientos/${item.accommodationSlug}`;
    const copy = isExperience ? experienceCopy : undefined;

    return (
        <Section
            className={EMAIL_TINTED_BOX_CLASS}
            style={styles.itemBox}
            data-card="list"
        >
            <Text style={styles.itemTitle}>
                {isExperience ? item.experienceName : item.accommodationName}
            </Text>
            <Text style={styles.previousPrice}>
                {copy?.previousPrice ?? 'Precio anterior'}: {previousPrice}
            </Text>
            <Text style={styles.currentPrice}>
                {copy?.currentPrice ?? 'Precio actual'}: <strong>{currentPrice}</strong>
            </Text>
            <Text style={styles.dropBadge}>
                {copy?.dropPercent.replace(
                    '{{percent}}',
                    new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
                        item.dropPercent
                    )
                ) ?? `Bajó un ${item.dropPercent}%`}
            </Text>
            <Button
                href={ctaUrl}
                variant="secondary"
            >
                {copy?.cta ?? (isExperience ? item.experienceName : 'Ver alojamiento')}
            </Button>
        </Section>
    );
}

const styles = {
    itemBox: {
        backgroundColor: '#f0fdf4',
        borderRadius: '8px',
        borderLeft: '4px solid #22c55e',
        padding: '16px 20px',
        margin: '0 0 12px'
    },
    itemTitle: {
        color: '#1e293b',
        fontSize: '16px',
        fontWeight: '600',
        lineHeight: '22px',
        margin: '0 0 8px'
    },
    previousPrice: {
        color: '#64748b',
        fontSize: '14px',
        lineHeight: '20px',
        margin: '0 0 2px',
        textDecoration: 'line-through'
    },
    currentPrice: {
        color: '#1e293b',
        fontSize: '15px',
        lineHeight: '20px',
        margin: '0 0 8px'
    },
    dropBadge: {
        color: '#15803d',
        fontSize: '14px',
        fontWeight: '700',
        lineHeight: '20px',
        margin: '0 0 12px'
    }
};
