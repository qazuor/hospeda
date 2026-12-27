/**
 * Query parameter that carries OUR subscription id on the provider's return trip.
 * The web result screen reads it server-side and scrubs it from the URL.
 */
export const AUTHORIZATION_RETURN_SUBSCRIPTION_PARAM = 'subscription';

/** Path of the result screen the provider sends the payer back to (default locale). */
export const AUTHORIZATION_RETURN_PATH = '/es/mi-cuenta/suscripcion/';

/**
 * Compose the `back_url` of a card authorization (HOS-1979).
 *
 * The provider appends `preapproval_id` itself when it redirects the payer back, so
 * the only thing carried here is our own subscription id: it lets the result screen
 * read the real state of THIS attempt. The origin comes from the environment
 * (`HOSPEDA_SITE_URL`), never a hardcoded host.
 *
 * @param input.siteUrl - Public origin of the web app.
 * @param input.subscriptionId - The local subscription the authorization belongs to.
 * @returns The absolute return URL.
 */
export function buildAuthorizationReturnUrl(input: {
    readonly siteUrl: string;
    readonly subscriptionId: string;
}): string {
    const url = new URL(AUTHORIZATION_RETURN_PATH, input.siteUrl);
    url.searchParams.set(AUTHORIZATION_RETURN_SUBSCRIPTION_PARAM, input.subscriptionId);
    return url.toString();
}

/** A supported agreement locale (`agreement_link.locale`). */
export type AgreementLocale = 'es' | 'en' | 'pt';

/** Normalizes an agreement locale to a supported one; anything else falls back to `es`. */
export function normalizeAgreementLocale(value: string): AgreementLocale {
    return value === 'en' || value === 'pt' ? value : 'es';
}

/**
 * Compose the `back_url` of an agreement authorization (AC-3.13).
 *
 * It points at the agreement result screen, in the agreement's locale, with NO id,
 * subscription or token: the provider appends `preapproval_id` itself, and the screen is
 * static. The origin comes from the environment (`HOSPEDA_SITE_URL`), never a hardcoded host.
 *
 * @param input.siteUrl - Public origin of the web app.
 * @param input.lang - The agreement link's locale (already normalized).
 * @returns The absolute return URL, without query parameters.
 */
export function buildAgreementReturnUrl(input: {
    readonly siteUrl: string;
    readonly lang: AgreementLocale;
}): string {
    return new URL(`/${input.lang}/acuerdo/resultado/`, input.siteUrl).toString();
}
