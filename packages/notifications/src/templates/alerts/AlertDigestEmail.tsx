import { Hr, Section, Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import type { AlertDigestPayload } from '../../types/alert.types.js';
import { Heading } from '../components/heading.js';
import { ALERT_DIGEST_SITE_BASE_URL } from './constants.js';
import { PriceDropItem } from './PriceDropItem.js';
import { PromoOfferItem } from './PromoOfferItem.js';

/**
 * Props for {@link AlertDigestEmail}.
 *
 * Identical in shape to `AlertDigestPayload` — the combined price-drop and
 * promo-offer digest for a single user, produced by
 * `AlertDigestDeliveryService`/`EmailAlertChannel` (SPEC-286 T-008) — so the
 * channel can call `AlertDigestEmail(payload)` directly with no adapter.
 *
 * Experience alerts use localized copy supplied by the API.
 */
export type AlertDigestEmailProps = AlertDigestPayload;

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
 * />
 * ```
 */
export function AlertDigestEmail({
    priceDrop,
    promoOffers,
    locale,
    experienceCopy
}: AlertDigestEmailProps) {
    const hasPriceDrop = priceDrop.length > 0;
    const accommodationDrops = priceDrop.filter((item) => item.listingType !== 'experience');
    const experienceDrops = priceDrop.filter((item) => item.listingType === 'experience');
    const hasPromoOffers = promoOffers.length > 0;
    const hasAnyItems = hasPriceDrop || hasPromoOffers;
    const heading = experienceCopy?.heading ?? 'Tus alertas de precios y ofertas';

    return (
        <EmailLayout previewText={heading}>
            <Heading>{heading}</Heading>

            {!hasAnyItems && (
                <Text style={styles.paragraph}>
                    No encontramos novedades de precio ni ofertas activas para tus alojamientos
                    guardados en las últimas 24 horas.
                </Text>
            )}

            {accommodationDrops.length > 0 && (
                <Section style={styles.section}>
                    <Text style={styles.sectionTitle}>
                        Bajó el precio de tus alojamientos guardados
                    </Text>
                    {accommodationDrops.map((item) => (
                        <PriceDropItem
                            key={item.alertId}
                            item={item}
                        />
                    ))}
                </Section>
            )}

            {experienceDrops.length > 0 && (
                <Section style={styles.section}>
                    <Text style={styles.sectionTitle}>{experienceCopy?.sectionTitle}</Text>
                    {experienceDrops.map((item) => (
                        <PriceDropItem
                            key={item.alertId}
                            item={item}
                            locale={locale}
                            experienceCopy={experienceCopy}
                        />
                    ))}
                </Section>
            )}

            {hasPriceDrop && hasPromoOffers && <Hr style={styles.divider} />}

            {hasPromoOffers && (
                <Section style={styles.section}>
                    <Text style={styles.sectionTitle}>Ofertas activas para vos</Text>
                    {promoOffers.map((item) => (
                        <PromoOfferItem
                            key={item.promotionId}
                            item={item}
                        />
                    ))}
                </Section>
            )}

            <Button
                href={`${ALERT_DIGEST_SITE_BASE_URL}/${experienceCopy ? locale : 'es'}/mi-cuenta/alertas`}
                variant="secondary"
            >
                {experienceCopy?.manageAlerts ?? 'Administrar mis alertas'}
            </Button>

            <Text style={styles.footerNote}>
                {experienceCopy?.footer ??
                    'Recibís este resumen porque tenés alertas de precio activas en Hospeda.'}
            </Text>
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
