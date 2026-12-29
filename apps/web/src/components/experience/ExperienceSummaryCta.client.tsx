/**
 * @file ExperienceSummaryCta.client.tsx
 * @description The contact CTA of the experience summary card. An island because
 * «sold out» changes over cached HTML (HOS-1040, P-183): the usual call, mail or
 * inquiry gives way to «Consultar nuevas fechas», and back.
 *
 * Hydration: `client:load`, to keep the window with a stale cached CTA short.
 *
 * @module components/experience/ExperienceSummaryCta
 */

import actionStyles from '@/components/listing/contact/ListingContactActions.module.css';
import { ListingSummaryActions } from '@/components/listing/contact/ListingSummaryActions.client';
import { useLiveSoldOut } from '@/hooks/use-live-sold-out';
import { ASK_NEW_DATES_KEY } from '@/lib/experience/sold-out-store';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import type { PriceCardAction } from '@/lib/listing-contact/price-card-action';

/** Props of {@link ExperienceSummaryCta}. */
export interface ExperienceSummaryCtaProps {
    readonly listingId: string;
    readonly locale: SupportedLocale;
    readonly panelId: string;
    readonly fallbackHref: string;
    /** The CTA while there are seats. */
    readonly usual: PriceCardAction;
    /** Server value; `undefined` without a contact channel (never swaps). */
    readonly soldOut?: boolean;
}

/**
 * Renders the CTA.
 *
 * @param props - See {@link ExperienceSummaryCtaProps}.
 */
export function ExperienceSummaryCta({
    listingId,
    locale,
    panelId,
    fallbackHref,
    usual,
    soldOut
}: ExperienceSummaryCtaProps) {
    const live = useLiveSoldOut(soldOut);
    const { t } = createTranslations(locale);

    if (!live && 'href' in usual) {
        return (
            <a
                className={`listing-price-card__cta ${actionStyles.primary} btn-gradient--accent btn-gradient--flat`}
                href={usual.href}
                data-contact-channel={usual.kind}
                data-interaction-kind={usual.interactionKind}
                data-listing-id={listingId}
                data-vertical="experience"
                data-contact-origin="summary"
            >
                {t(usual.labelKey)}
            </a>
        );
    }
    const labelKey = live ? ASK_NEW_DATES_KEY : usual.kind === 'inquire' ? usual.labelKey : null;
    if (!labelKey) return null;
    return (
        <ListingSummaryActions
            listingId={listingId}
            vertical="experience"
            locale={locale}
            hasWhatsapp={false}
            panelId={panelId}
            primaryLabelKey={labelKey}
            fallbackHref={fallbackHref}
        />
    );
}
