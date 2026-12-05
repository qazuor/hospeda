/**
 * The reads the HOS-2780 translators need from the API composition root (spec 7.4):
 * public URLs of the web app, the partner public-page entitlement and the verticals'
 * plan-change direction. They live in `apps/api` (or join billing and verticals,
 * which only the composition root may do), so service-core receives them injected
 * instead of reaching for them.
 *
 * @module services/integration/integration-translator-deps
 */

import { planCatalogModel } from '@repo/db';
import type { IntegrationTranslatorDeps } from '@repo/service-core';
import { createPlanCatalogInverse } from '@repo/verticals';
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
 * - `changeDirection`: the verticals' verdict on a plan change
 *   (`createPlanCatalogInverse`), the same one billing routes plan changes by; it
 *   reads immutable plan versions through its own pool connection (HOS-2780 PR 3).
 *
 * `partnerHasPublicPage` does NOT run on the relay's transaction: the effective-set
 * port (`getListingAccessPorts().effectiveSet`) carries no `tx` in its contract, so
 * it reads through its own pool connection and the Redis snapshot cache. That is
 * safe while the relay holds its advisory lock: those reads are plain SELECTs that
 * take no row lock and wait on none (the relay holds no lock on the billing or
 * catalog tables they read), and only one relay run holds the lock at a time, so a
 * run needs at most one extra pooled connection. What it reads is committed live
 * state, not the state at capture time (spec R-6).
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
            (await readPartnerPresenceKeys({ userId: ownerUserId })).publicPage,
        changeDirection: createPlanCatalogInverse({ reader: planCatalogModel }).changeDirection
    };
}
