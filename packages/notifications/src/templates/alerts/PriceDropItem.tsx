import { Section, Text } from '@react-email/components';
import { Button, EMAIL_TINTED_BOX_CLASS } from '@repo/email';
import type { PriceDropMatch } from '../../types/alert.types.js';
import { formatCurrency } from '../utils/index.js';
import { buildAlertDigestLink } from './constants.js';
import { getAlertDigestCopy, getAlertDigestFormatTag, resolveAlertDigestLocale } from './copy.js';

/**
 * Props for {@link PriceDropItem}.
 */
export interface PriceDropItemProps {
    /** The price-drop match to render as a single row. */
    item: PriceDropMatch;
    /** Recipient's locale (`es`, `en`, `pt`; anything else renders in Spanish). */
    locale: string;
    /** Public site base URL (`HOSPEDA_SITE_URL`). */
    siteUrl: string;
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
export function PriceDropItem({ item, locale, siteUrl }: PriceDropItemProps) {
    const resolvedLocale = resolveAlertDigestLocale({ locale });
    const copy = getAlertDigestCopy({ locale });
    const isExperience = item.listingType === 'experience';
    const currency = item.currency ?? 'ARS';
    const money = (amount: number) =>
        isExperience || resolvedLocale !== 'es'
            ? new Intl.NumberFormat(getAlertDigestFormatTag({ locale }), {
                  style: 'currency',
                  currency
              }).format(amount / 100)
            : formatCurrency({ amount, currency });
    const shown = (amount: number) =>
        item.isFromPrice ? copy.fromPrice(money(amount)) : money(amount);
    const previousPrice = shown(item.basePriceSnapshot);
    const currentPrice = shown(item.currentPrice);
    const ctaUrl = buildAlertDigestLink({
        siteUrl,
        locale: resolvedLocale,
        path: isExperience
            ? `experiencias/${encodeURIComponent(item.experienceSlug)}/`
            : `alojamientos/${item.accommodationSlug}`
    });
    const percent = new Intl.NumberFormat(getAlertDigestFormatTag({ locale }), {
        maximumFractionDigits: 2
    }).format(item.dropPercent);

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
                {isExperience ? copy.previousPricePerPerson : copy.previousPrice}: {previousPrice}
            </Text>
            <Text style={styles.currentPrice}>
                {isExperience ? copy.currentPricePerPerson : copy.currentPrice}:{' '}
                <strong>{currentPrice}</strong>
            </Text>
            <Text style={styles.dropBadge}>{copy.dropPercent(percent)}</Text>
            <Button
                href={ctaUrl}
                variant="secondary"
            >
                {isExperience ? copy.viewExperience : copy.viewAccommodation}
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
