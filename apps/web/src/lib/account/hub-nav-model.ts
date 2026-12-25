/**
 * @file hub-nav-model.ts
 * @description Builds the account nav model for a hub PAGE (`/mi-cuenta/viajes`,
 * `/mi-cuenta/perfil`, HOS-2756). The pages need the same gated groups the
 * shell renders, so they ask for the model with the same inputs `AccountLayout`
 * uses, instead of keeping a second list of entries.
 *
 * `/mi-cuenta/*` pages are the personalized surface and may read the session
 * (`cacheable-pages-are-session-blind` exempts them); the caller reads it and
 * passes the facts in, which keeps this module free of `Astro`.
 *
 * @module lib/account/hub-nav-model
 */

import { canOpenAddonStore } from '@/lib/account-billing-presence';
import { type AccountNavModel, buildAccountNavModel } from '@/lib/account-nav-model';
import { getConfiguredMcpUrl } from '@/lib/mcp-discovery';

/** The session facts the model needs. */
export interface HubNavUser {
    readonly id: string;
    readonly roles?: readonly string[] | null;
    readonly permissions?: readonly string[];
    readonly ownsHostTradeListing?: boolean;
    readonly ownsPartner?: boolean;
}

/**
 * Builds the nav model for a hub page.
 *
 * @param input - Options object.
 * @param input.user - The signed-in user's session facts.
 * @param input.cookieHeader - The request cookies, forwarded to the billing presence read.
 * @param input.activeSection - The page's `activeSection`.
 * @returns The model, gated by the user's effective permissions.
 */
export async function resolveHubNavModel({
    user,
    cookieHeader,
    activeSection
}: {
    readonly user: HubNavUser;
    readonly cookieHeader?: string;
    readonly activeSection: string;
}): Promise<AccountNavModel> {
    const mcpEnabled = (await getConfiguredMcpUrl()) !== null;
    const addonStore = await canOpenAddonStore({ userId: user.id, cookieHeader });
    return buildAccountNavModel({
        canOpenAddonStore: addonStore,
        roles: user.roles ?? null,
        permissions: user.permissions ?? [],
        ownsHostTradeListing: user.ownsHostTradeListing === true,
        ownsPartner: user.ownsPartner === true,
        mcpEnabled,
        activeSection
    });
}
