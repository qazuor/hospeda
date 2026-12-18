/**
 * @file constants.ts
 * @description Application-wide constants for the Hospeda web app.
 */

import { BRAND_CONTACT_EMAIL, BRAND_SOCIAL_PROFILES } from '@repo/config';
import { ARGENTINE_JURISDICTION_NAMES } from './argentine-jurisdictions';
import { getBrandPhoneE164, getBrandPhoneWhatsAppUrl } from './brand-phone';

/** Brand name used in titles, meta tags, and UI */
export const BRAND_NAME = 'Hospeda';

/**
 * Brand primary color as an sRGB hex string, derived from `--brand-primary`
 * (river[500] = oklch(0.63 0.19 259) converted to sRGB).
 *
 * Used in:
 *  - `<meta name="theme-color">` across all layout shells
 *  - `theme_color` in public/site.webmanifest
 *
 * Single source of truth — do NOT hardcode this hex in layout files.
 *
 * @see packages/design-tokens/src/tokens/colors.ts (river canonical value)
 * @see packages/design-tokens/src/themes/web-light.ts (brand-primary mapping)
 * @see SPEC-157 REQ-18
 */
export const BRAND_THEME_COLOR = '#3885f9' as const;

/**
 * Dark-mode brand color as an sRGB hex string, derived from `--brand-primary`
 * in the dark theme (river tuned for dark surfaces:
 * `oklch(0.68 0.17 259)` converted to sRGB).
 *
 * Emitted as a second `<meta name="theme-color">` gated by
 * `media="(prefers-color-scheme: dark)"` so the browser UI chrome stays on the
 * brand blue (instead of a brighter light-mode value) when the OS is in dark
 * mode. The light value remains {@link BRAND_THEME_COLOR}.
 *
 * Single source of truth — do NOT hardcode this hex in layout files.
 *
 * @see packages/design-tokens/src/themes/web-dark.ts (brand-primary mapping)
 * @see SPEC-157 REQ-18 (follow-up: dark-mode theme-color variant)
 */
export const BRAND_THEME_COLOR_DARK = '#5396ff' as const;

/** Separator between page title and brand name */
export const TITLE_SEPARATOR = ' | ';

/**
 * Brand handle on X (Twitter), including the leading `@`. Emitted as
 * `<meta name="twitter:site">` so Twitter attributes shared cards to the brand.
 *
 * Kept in sync with the `x` entry in {@link SOCIAL_PROFILES}
 * (`x.com/HospedaLitoral`); a test asserts the two stay coherent.
 */
export const TWITTER_SITE_HANDLE = '@HospedaLitoral' as const;

/**
 * The brand's WhatsApp `wa.me` link, derived from `HOSPEDA_BRAND_PHONE`
 * (HOS-364 — see `./brand-phone`). Resolved once at module load and asserted
 * non-null: the configured brand number is expected to always be dialable,
 * so a `null` here means the env var is misconfigured and failing loudly at
 * startup beats silently shipping a dead WhatsApp link.
 */
const brandWhatsAppUrl = getBrandPhoneWhatsAppUrl();
if (!brandWhatsAppUrl) {
    throw new Error(
        '[web] HOSPEDA_BRAND_PHONE is configured but does not resolve to a dialable WhatsApp link'
    );
}

/**
 * Official social profiles for the Hospeda brand. Single source of truth for
 * both `SocialLinks.astro` (rendered footer links) and `OrganizationJsonLd.astro`
 * (schema.org Organization `sameAs`).
 *
 * `platform` keys the icon + accessible label in SocialLinks; `url` is the
 * canonical profile URL. Order here is the render order in the footer.
 *
 * The four env-independent profiles come from `BRAND_SOCIAL_PROFILES` in
 * `@repo/config` (HOS-2565 D12), which the user email footer also renders.
 * WhatsApp is appended here because its URL derives from `HOSPEDA_BRAND_PHONE`.
 */
export const SOCIAL_PROFILES = [
    ...BRAND_SOCIAL_PROFILES,
    { platform: 'whatsapp', url: brandWhatsAppUrl }
] as const;

/** A social platform key (e.g. for mapping to an icon component). */
export type SocialPlatform = (typeof SOCIAL_PROFILES)[number]['platform'];

/**
 * Brand profile URLs for schema.org Organization `sameAs`. Derived from
 * SOCIAL_PROFILES, excluding WhatsApp — a messaging channel, not a brand
 * profile, so it does not belong in `sameAs`.
 */
export const SOCIAL_PROFILE_URLS: readonly string[] = SOCIAL_PROFILES.filter(
    (profile) => profile.platform !== 'whatsapp'
).map((profile) => profile.url);

/**
 * Canonical organization facts for the Hospeda brand. Single source of truth
 * for the schema.org `Organization` structured data emitted on the homepage
 * (`OrganizationJsonLd.astro`). Enriching the Organization node with contact,
 * address, and area-served data helps search engines and AI assistants answer
 * "what is Hospeda / how do I reach them / where do they operate" questions.
 *
 * `address` maps to schema.org `PostalAddress`; `areaServed` maps to a
 * schema.org `State` contained in a `Country`.
 *
 * @see SPEC-157 REQ-5 (Organization JSON-LD)
 */
export const ORGANIZATION_INFO = {
    /** One-paragraph description of the platform. */
    description:
        'Hospeda es la guía para descubrir alojamientos, lugares para comer y salir y experiencias en el Litoral de Entre Ríos, Argentina, con información turística de la región.',
    /**
     * Public contact phone in E.164 form, derived from `HOSPEDA_BRAND_PHONE`
     * (HOS-364 — see `./brand-phone`). Deliberately WITHOUT the AR mobile
     * `9`: that prefix is WhatsApp-specific ({@link SOCIAL_PROFILES}'
     * `whatsapp` entry carries it) and would be wrong on a plain phone call,
     * which is what this schema.org field represents.
     */
    telephone: getBrandPhoneE164(),
    /** Public contact email. */
    email: BRAND_CONTACT_EMAIL,
    /** Postal address fields (schema.org PostalAddress). */
    address: {
        streetAddress: 'Ruta Provincial 39, km 142, lote 19',
        addressLocality: 'Concepción del Uruguay',
        addressRegion: ARGENTINE_JURISDICTION_NAMES['entre-rios'],
        postalCode: '3260',
        addressCountry: 'AR'
    },
    /** Geographic area the platform serves (schema.org State → Country). */
    areaServed: {
        name: ARGENTINE_JURISDICTION_NAMES['entre-rios'],
        containedInPlace: { name: 'Argentina' }
    },
    /** Year the organization was founded (ISO 8601 year). */
    foundingDate: '2026'
} as const;
