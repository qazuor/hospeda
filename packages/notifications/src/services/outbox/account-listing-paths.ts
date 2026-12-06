/**
 * Where a notice sends the reader inside Mi Cuenta (HOS-2565 §7.5).
 *
 * The per-vertical listing pages live in ONE declarative map, so no renderer
 * branches on a vertical: a renderer asks the map for a path and a new vertical
 * is a type error here until somebody decides its page.
 *
 * @module services/outbox/account-listing-paths
 */

/**
 * The verticals whose listings share the publication machine. Literal values
 * of `VerticalEnum` (`@repo/schemas`), which this package does not depend on.
 */
export type ListingNoticeVertical = 'accommodation' | 'venue' | 'experience';

/** The owner's Mi Cuenta listing page, per vertical. */
export const ACCOUNT_LISTINGS_PATH: Readonly<Record<ListingNoticeVertical, string>> = {
    accommodation: '/es/mi-cuenta/propiedades/',
    venue: '/es/mi-cuenta/comercio/',
    experience: '/es/mi-cuenta/comercio/'
};

/** Mi Suscripción, the page every billing notice sends the reader to. */
export const SUBSCRIPTION_PATH = '/es/mi-cuenta/suscripcion/';

/** Where one receipt opens directly, as a PDF (HOS-2682). The id is appended to it. */
export const RECEIPT_PATH = '/es/mi-cuenta/recibos/';

/**
 * The link behind a notice's "Ver recibo" button (HOS-2566, direct since
 * HOS-2682): the receipt's own page, which opens the PDF itself with no account
 * page around it. The receipt needs the owner's session: without one the reader
 * signs in and lands back on the receipt, and a receipt that is somebody else's
 * answers the same "not found" as one that does not exist.
 *
 * @param input.siteUrl - Site origin, with or without a trailing slash
 * @param input.receiptId - The receipt row id
 */
export function buildReceiptUrl(input: {
    readonly siteUrl: string;
    readonly receiptId: string;
    /**
     * HOS-2765: capability token that opens THIS receipt without a session. Absent on
     * notices queued before it existed, whose link keeps asking for the login.
     */
    readonly token?: string | null;
}): string {
    const base = `${input.siteUrl.replace(/\/$/, '')}${RECEIPT_PATH}${encodeURIComponent(input.receiptId)}/`;
    return input.token ? `${base}?t=${encodeURIComponent(input.token)}` : base;
}

/** The public contact page, where a notice sends a reader with questions. */
export const CONTACT_PATH = '/es/contacto/';

/** Whether a value names a vertical that has a Mi Cuenta listing page. */
export function isListingNoticeVertical(value: unknown): value is ListingNoticeVertical {
    return typeof value === 'string' && Object.hasOwn(ACCOUNT_LISTINGS_PATH, value);
}

/**
 * Absolute URL of the owner's listing page for one vertical.
 *
 * @param input.siteUrl - Site origin, with or without a trailing slash
 * @param input.vertical - A listing vertical
 * @returns The absolute URL
 *
 * @example
 * ```ts
 * resolveAccountListingsUrl({ siteUrl: 'https://hospeda.com.ar', vertical: 'venue' })
 * // "https://hospeda.com.ar/es/mi-cuenta/comercio/"
 * ```
 */
export function resolveAccountListingsUrl(input: {
    readonly siteUrl: string;
    readonly vertical: ListingNoticeVertical;
}): string {
    return `${input.siteUrl.replace(/\/$/, '')}${ACCOUNT_LISTINGS_PATH[input.vertical]}`;
}

/**
 * Pricing page slug under `/es/planes/<slug>/precios/`, per product domain.
 *
 * Mirrors `PRICING_PAGE_PATH_BY_AUDIENCE` of `apps/web/src/lib/pricing-plans.ts`
 * (this package cannot import the web app). One declarative map shared by the
 * trial campaign renderers and the AI quota threshold renderer, so a pricing
 * page that moves is repointed in one place.
 */
export const PLANS_PRICING_SLUG: Readonly<Record<string, string>> = {
    accommodation: 'anfitriones',
    venue: 'comer-y-salir',
    experience: 'experiencias',
    tourist: 'turistas'
};

/**
 * Absolute URL of the pricing page of one product domain, or `null` when the
 * domain has no pricing page.
 *
 * @param input.siteUrl - Site origin, with or without a trailing slash
 * @param input.vertical - Literal vertical value (`accommodation`, `venue`, ...)
 * @returns The URL, or `null` for an unknown domain
 */
export function resolvePlansPricingUrl(input: {
    readonly siteUrl: string;
    readonly vertical: string;
}): string | null {
    if (!Object.hasOwn(PLANS_PRICING_SLUG, input.vertical)) return null;
    return `${input.siteUrl.replace(/\/$/, '')}/es/planes/${PLANS_PRICING_SLUG[input.vertical]}/precios/`;
}
