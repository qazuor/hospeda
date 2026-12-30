/**
 * Localized copy of the alerts & offers daily digest (HOS-3203).
 *
 * Kept here because this package does not use `@repo/i18n`, the same way the
 * other localized templates do it (`ai-questions-weekly-digest.tsx`,
 * `listing-review-received.tsx`, ...). Mirrors the strings registered under
 * `notifications.alerts.digest` in `packages/i18n/src/locales/{es,en,pt}`.
 *
 * @module templates/alerts/copy
 */

/** Locales the digest is written in. */
export type AlertDigestLocale = 'es' | 'en' | 'pt';

/** Copy of one locale. */
export interface AlertDigestCopy {
    readonly heading: string;
    readonly empty: string;
    readonly accommodationSectionTitle: string;
    readonly experienceSectionTitle: string;
    readonly promoSectionTitle: string;
    readonly previousPrice: string;
    readonly previousPricePerPerson: string;
    readonly currentPrice: string;
    readonly currentPricePerPerson: string;
    /** The lowest price of a complex or hotel. */
    readonly fromPrice: (price: string) => string;
    readonly dropPercent: (percent: string) => string;
    readonly viewAccommodation: string;
    readonly viewExperience: string;
    readonly manageAlerts: string;
    readonly footer: string;
    readonly validUntil: (date: string) => string;
    readonly noExpiry: string;
    readonly percentageDiscount: (value: string) => string;
    readonly fixedDiscount: (amount: string) => string;
    readonly freeNight: string;
}

const COPY: Readonly<Record<AlertDigestLocale, AlertDigestCopy>> = {
    es: {
        heading: 'Tus alertas de precios y ofertas',
        empty: 'No encontramos novedades de precio ni ofertas activas para tus alojamientos guardados en las últimas 24 horas.',
        accommodationSectionTitle: 'Bajó el precio de tus alojamientos guardados',
        experienceSectionTitle: 'Bajó el precio de las experiencias que seguís',
        promoSectionTitle: 'Ofertas activas para vos',
        previousPrice: 'Precio anterior',
        previousPricePerPerson: 'Precio anterior por persona',
        currentPrice: 'Precio actual',
        currentPricePerPerson: 'Precio actual por persona',
        fromPrice: (price) => `Desde ${price}`,
        dropPercent: (percent) => `Bajó un ${percent}%`,
        viewAccommodation: 'Ver alojamiento',
        viewExperience: 'Ver experiencia',
        manageAlerts: 'Administrar mis alertas',
        footer: 'Recibís este resumen porque tenés alertas de precio activas en Hospeda.',
        validUntil: (date) => `Válida hasta: ${date}`,
        noExpiry: 'Sin vencimiento',
        percentageDiscount: (value) => `${value}% de descuento`,
        fixedDiscount: (amount) => `${amount} de descuento`,
        freeNight: 'Noche gratis'
    },
    en: {
        heading: 'Your price drop and offer alerts',
        empty: 'We found no price changes or active offers for your saved accommodations in the last 24 hours.',
        accommodationSectionTitle: 'Price dropped on your saved accommodations',
        experienceSectionTitle: 'Prices dropped for experiences you follow',
        promoSectionTitle: 'Active offers for you',
        previousPrice: 'Previous price',
        previousPricePerPerson: 'Previous price per person',
        currentPrice: 'Current price',
        currentPricePerPerson: 'Current price per person',
        fromPrice: (price) => `From ${price}`,
        dropPercent: (percent) => `Dropped ${percent}%`,
        viewAccommodation: 'View accommodation',
        viewExperience: 'View experience',
        manageAlerts: 'Manage my alerts',
        footer: 'You received this digest because you have active price alerts on Hospeda.',
        validUntil: (date) => `Valid until: ${date}`,
        noExpiry: 'No expiry',
        percentageDiscount: (value) => `${value}% off`,
        fixedDiscount: (amount) => `${amount} off`,
        freeNight: 'Free night'
    },
    pt: {
        heading: 'Seus alertas de preço e ofertas',
        empty: 'Não encontramos novidades de preço nem ofertas ativas para as suas hospedagens salvas nas últimas 24 horas.',
        accommodationSectionTitle: 'O preço caiu nas suas hospedagens salvas',
        experienceSectionTitle: 'O preço das experiências que você acompanha baixou',
        promoSectionTitle: 'Ofertas ativas para você',
        previousPrice: 'Preço anterior',
        previousPricePerPerson: 'Preço anterior por pessoa',
        currentPrice: 'Preço atual',
        currentPricePerPerson: 'Preço atual por pessoa',
        fromPrice: (price) => `A partir de ${price}`,
        dropPercent: (percent) => `Caiu ${percent}%`,
        viewAccommodation: 'Ver hospedagem',
        viewExperience: 'Ver experiência',
        manageAlerts: 'Gerenciar meus alertas',
        footer: 'Você recebeu este resumo porque tem alertas de preço ativos na Hospeda.',
        validUntil: (date) => `Válida até: ${date}`,
        noExpiry: 'Sem vencimento',
        percentageDiscount: (value) => `${value}% de desconto`,
        fixedDiscount: (amount) => `${amount} de desconto`,
        freeNight: 'Noite grátis'
    }
};

/** BCP 47 tag used to format numbers and dates per digest locale. */
const FORMAT_TAG: Readonly<Record<AlertDigestLocale, string>> = {
    es: 'es-AR',
    en: 'en-US',
    pt: 'pt-BR'
};

/**
 * Narrows a free-form locale to one the digest is written in (anything else is Spanish).
 *
 * @param input - The recipient's locale.
 * @returns `es`, `en` or `pt`.
 */
export function resolveAlertDigestLocale(input: { readonly locale: string }): AlertDigestLocale {
    return input.locale === 'en' || input.locale === 'pt' ? input.locale : 'es';
}

/**
 * Returns the digest copy for a locale.
 *
 * @param input - The recipient's locale.
 * @returns The copy of that locale (Spanish for an unknown one).
 */
export function getAlertDigestCopy(input: { readonly locale: string }): AlertDigestCopy {
    return COPY[resolveAlertDigestLocale(input)];
}

/**
 * Returns the BCP 47 tag used to format numbers and dates for a locale.
 *
 * @param input - The recipient's locale.
 * @returns The format tag.
 */
export function getAlertDigestFormatTag(input: { readonly locale: string }): string {
    return FORMAT_TAG[resolveAlertDigestLocale(input)];
}
