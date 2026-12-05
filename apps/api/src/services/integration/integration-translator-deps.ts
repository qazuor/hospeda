/**
 * The reads the HOS-2780 translators need from the API composition root (spec 7.4):
 * public URLs of the web app and the partner public-page entitlement. Both live in
 * `apps/api`, so service-core receives them injected instead of reaching for them.
 *
 * @module services/integration/integration-translator-deps
 */

import type { IntegrationTranslatorDeps } from '@repo/service-core';
import { env } from '../../utils/env';
import { buildListingPublicUrl, MINTED_TARGET_LOCALE } from '../listing-qr-sheet/qr-sheet-content';
import { readPartnerPresenceKeys } from '../partner-presence/partner-presence-read.service';

/**
 * Builds the production translator dependencies.
 *
 * - `listingPublicUrl`: the same builder the printed QR sheets use (Spanish path
 *   segments, market-default locale). A partner page lives at
 *   `/{locale}/partners/{slug}/` (HOS-294).
 * - `partnerHasPublicPage`: the owner's effective `partner_public_page` key, read
 *   exactly as every public partner surface reads it.
 *
 * @param input - Optional `siteUrl` override (tests); defaults to `HOSPEDA_SITE_URL`.
 * @returns The dependencies for `createIntegrationTranslatorRegistry`.
 */
export function buildIntegrationTranslatorDeps(
    input: { readonly siteUrl?: string } = {}
): IntegrationTranslatorDeps {
    const siteUrl = input.siteUrl ?? env.HOSPEDA_SITE_URL;
    return {
        listingPublicUrl: ({ vertical, slug }) => {
            if (vertical === 'partner') {
                const base = siteUrl.replace(/\/$/, '');
                return `${base}/${MINTED_TARGET_LOCALE}/partners/${encodeURIComponent(slug)}/`;
            }
            return buildListingPublicUrl({ vertical, slug, locale: MINTED_TARGET_LOCALE, siteUrl });
        },
        partnerHasPublicPage: async ({ ownerUserId }) =>
            (await readPartnerPresenceKeys({ userId: ownerUserId })).publicPage
    };
}
