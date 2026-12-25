import { Hr, Section, Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import type { AlertDigestPayload } from '../../types/alert.types.js';
import { Heading } from '../components/heading.js';
import { buildAlertDigestLink } from './constants.js';
import { getAlertDigestCopy, resolveAlertDigestLocale } from './copy.js';
import { PriceDropItem } from './PriceDropItem.js';
import { PromoOfferItem } from './PromoOfferItem.js';

/**
 * Props for {@link AlertDigestEmail}.
 *
 * The combined price-drop and promo-offer digest for a single user, produced by
 * `AlertDigestDeliveryService`/`EmailAlertChannel` (SPEC-286 T-008), plus the
 * public site base URL injected by the channel (HOS-3203). Every user-facing
 * string is resolved from the payload's `locale` (es, en, pt).
 */
export type AlertDigestEmailProps = AlertDigestPayload & {
    /** Public site base URL (`HOSPEDA_SITE_URL`), used to build every link. */
    readonly siteUrl: string;
};

/**
 * Daily "alerts & offers" digest email.
 *
 * Renders a price-drop section when `priceDrop` has items, a promo-offer
 * section when `promoOffers` has items, and both sections when both are
 * populated (separated by a divider). Renders a safe "nothing new" fallback
 * text when both arrays are empty — `EmailAlertChannel.deliver()` already
 * guards against calling this template at all in that case (SPEC-286 T-008),
 * but the template itself must not render blank or throw if invoked directly
 * (e.g. in a test, or by a future caller that doesn't apply that guard).
 *
 * @param props - The combined price-drop + promo-offer digest for one user
 *
 * @example
 * ```tsx
 * <AlertDigestEmail
 *   userId="u1"
 *   userEmail="tourist@example.com"
 *   locale="es"
 *   priceDrop={[...]}
 *   promoOffers={[...]}
 *   siteUrl="https://hospeda.com.ar"
 * />
 * ```
 */
export function AlertDigestEmail({
    priceDrop,
    promoOffers,
    locale,
    siteUrl
}: AlertDigestEmailProps) {
    const copy = getAlertDigestCopy({ locale });
    const layoutLocale = resolveAlertDigestLocale({ locale });
    const hasPriceDrop = priceDrop.length > 0;
    const accommodationDrops = priceDrop.filter((item) => item.listingType !== 'experience');
    const experienceDrops = priceDrop.filter((item) => item.listingType === 'experience');
    const hasPromoOffers = promoOffers.length > 0;
    const hasAnyItems = hasPriceDrop || hasPromoOffers;
    const heading = copy.heading;

    return (
        <EmailLayout
            previewText={heading}
            locale={layoutLocale}
        >
            <Heading>{heading}</Heading>

            {!hasAnyItems && <Text style={styles.paragraph}>{copy.empty}</Text>}

            {accommodationDrops.length > 0 && (
                <Section style={styles.section}>
                    <Text style={styles.sectionTitle}>{copy.accommodationSectionTitle}</Text>
                    {accommodationDrops.map((item) => (
                        <PriceDropItem
                            key={item.alertId}
                            item={item}
                            locale={locale}
                            siteUrl={siteUrl}
                        />
                    ))}
                </Section>
            )}

            {experienceDrops.length > 0 && (
                <Section style={styles.section}>
                    <Text style={styles.sectionTitle}>{copy.experienceSectionTitle}</Text>
                    {experienceDrops.map((item) => (
                        <PriceDropItem
                            key={item.alertId}
                            item={item}
                            locale={locale}
                            siteUrl={siteUrl}
                        />
                    ))}
                </Section>
            )}

            {hasPriceDrop && hasPromoOffers && <Hr style={styles.divider} />}

            {hasPromoOffers && (
                <Section style={styles.section}>
                    <Text style={styles.sectionTitle}>{copy.promoSectionTitle}</Text>
                    {promoOffers.map((item) => (
                        <PromoOfferItem
                            key={item.promotionId}
                            item={item}
                            locale={locale}
                            siteUrl={siteUrl}
                        />
                    ))}
                </Section>
            )}

            <Button
                href={buildAlertDigestLink({
                    siteUrl,
                    locale: layoutLocale,
                    path: 'mi-cuenta/alertas'
                })}
                variant="secondary"
            >
                {copy.manageAlerts}
            </Button>

            <Text style={styles.footerNote}>{copy.footer}</Text>
        </EmailLayout>
    );
}

const styles = {
    paragraph: {
        color: '#475569',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '0 0 16px'
    },
    section: {
        margin: '0 0 8px'
    },
    sectionTitle: {
        color: '#1e293b',
        fontSize: '16px',
        fontWeight: '700',
        lineHeight: '22px',
        margin: '0 0 12px'
    },
    divider: {
        borderColor: '#e2e8f0',
        margin: '24px 0'
    },
    footerNote: {
        color: '#64748b',
        fontSize: '14px',
        lineHeight: '20px',
        margin: '24px 0 0',
        textAlign: 'center' as const
    }
};
