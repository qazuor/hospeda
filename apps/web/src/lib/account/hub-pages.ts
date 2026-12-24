/**
 * @file hub-pages.ts
 * @description The rows of the two personal hub pages, `/mi-cuenta/viajes`
 * (Mis viajes) and `/mi-cuenta/perfil` (Mi perfil) (HOS-2756 section 6.4).
 *
 * Pure: both builders reshape the {@link AccountNavModel}, which has already
 * gated every entry by effective permissions, so a hub never keeps a second list
 * of what a person may see. Nothing here decides from a role.
 *
 * @module lib/account/hub-pages
 */

import type { IconProps } from '@repo/icons';
import type { ComponentType } from 'react';
import {
    ADDONS_NAV_ITEM_ID,
    AI_ASSISTANTS_NAV_ITEM_ID,
    CLIENT_ACCOUNTS_NAV_ITEM_ID,
    REFERRALS_NAV_ITEM_ID
} from '@/config/navigation';
import type { AccountNavModel } from '@/lib/account-nav-model';
import { buildAdminPanelItem } from '@/lib/admin-panel-link';
import type { SupportedLocale } from '@/lib/i18n';

/** One big row of a hub page. */
export interface HubRow {
    /** Stable id, rendered as `data-row` (tests, analytics). */
    readonly id: string;
    /** i18n key of the label, or already-resolved text when `label` is set. */
    readonly labelKey: string;
    /** Resolved label that replaces `labelKey` (the admin link toggles staff/host wording). */
    readonly label?: string;
    /** i18n key of the subtitle line, when the row has one. */
    readonly descriptionKey?: string;
    /** Path under the locale (no leading slash), or an absolute URL when `external`. */
    readonly path: string;
    /** True when `path` is an absolute URL outside the site (the admin panel). */
    readonly external?: boolean;
    readonly icon: ComponentType<IconProps>;
    /** Which island renders at the end of the row, when one does. */
    readonly trailing?: 'whatsNew';
    /** Island that fills the subtitle line at runtime (the current plan name). */
    readonly descriptionIsland?: 'planName';
}

/** A titled group of rows. */
export interface HubSection {
    readonly id: 'data' | 'help' | 'discover' | 'admin';
    /** i18n key of the heading; absent for a headerless group. */
    readonly titleKey?: string;
    readonly rows: readonly HubRow[];
}

/** Id of the nav group holding the personal pages. */
const ACCOUNT_GROUP_ID = 'cuenta';

/** Id of the nav group holding the former tourist pages. */
const TRIPS_GROUP_ID = 'turista';

/** «Mis datos» entries, in display order (nav item ids of the `cuenta` group). */
const DATA_ITEM_IDS = [
    'editProfile',
    'subscription',
    'preferences',
    'newsletter',
    AI_ASSISTANTS_NAV_ITEM_ID,
    ADDONS_NAV_ITEM_ID,
    REFERRALS_NAV_ITEM_ID,
    CLIENT_ACCOUNTS_NAV_ITEM_ID
] as const;

/** «Ayuda» entries, in display order. */
const HELP_ITEM_IDS = ['whatsNew', 'help'] as const;

/** Subtitles of the rows that carry one. */
const DESCRIPTION_KEYS: Readonly<Record<string, string>> = {
    preferences: 'account.pages.profile.preferencesDescription'
};

/**
 * The rows of Mis viajes: every `turista` entry the person may see, in nav order.
 *
 * @param input - Options object.
 * @param input.navModel - The request's nav model.
 * @returns The rows (never empty for a signed-in account: the group is ungated).
 */
export function buildTripsHubRows({
    navModel
}: {
    readonly navModel: AccountNavModel;
}): readonly HubRow[] {
    const group = navModel.groups.find((entry) => entry.group.id === TRIPS_GROUP_ID);
    return (group?.items ?? []).map(({ item }) => ({
        id: item.id,
        labelKey: item.i18nKey,
        path: item.href,
        icon: item.icon
    }));
}

/** Input of {@link buildProfileHubSections}. */
export interface BuildProfileHubSectionsInput {
    readonly navModel: AccountNavModel;
    readonly locale: SupportedLocale;
    /** The session's effective permissions (decide the admin link). */
    readonly permissions: readonly string[];
    /** Admin panel base URL; `undefined` hides the link. */
    readonly adminPanelUrl: string | undefined;
}

/**
 * The sections of Mi perfil: «Mis datos», «Ayuda», «Descubrí más», and a
 * headerless one with the admin panel link when the person may enter it. Empty
 * sections are dropped. Sign-out is not a row: it is its own island below.
 *
 * @param input - See {@link BuildProfileHubSectionsInput}.
 * @returns The non-empty sections in display order.
 */
export function buildProfileHubSections({
    navModel,
    locale,
    permissions,
    adminPanelUrl
}: BuildProfileHubSectionsInput): readonly HubSection[] {
    const account = navModel.groups.find((entry) => entry.group.id === ACCOUNT_GROUP_ID);
    const pick = (ids: readonly string[]): readonly HubRow[] =>
        ids.flatMap((id) => {
            const found = account?.items.find((entry) => entry.item.id === id);
            if (!found) return [];
            const row: HubRow = {
                id,
                labelKey: found.item.i18nKey,
                descriptionKey: DESCRIPTION_KEYS[id],
                path: found.item.href,
                icon: found.item.icon,
                ...(id === 'whatsNew' ? { trailing: 'whatsNew' as const } : {}),
                ...(id === 'subscription' ? { descriptionIsland: 'planName' as const } : {})
            };
            return [row];
        });

    const doors: readonly HubRow[] = navModel.doors.map(({ door }) => ({
        id: door.id,
        labelKey: door.i18nKey,
        path: door.href,
        icon: door.icon
    }));

    const admin = buildAdminPanelItem({ locale, adminPanelUrl, permissions });
    const adminRows: readonly HubRow[] = admin
        ? [
              {
                  id: 'adminPanel',
                  labelKey: 'account.pages.profile.adminPanel',
                  label: admin.label,
                  path: admin.href,
                  external: true,
                  icon: admin.icon
              }
          ]
        : [];

    const sections: readonly HubSection[] = [
        { id: 'data', titleKey: 'account.pages.profile.dataTitle', rows: pick(DATA_ITEM_IDS) },
        { id: 'help', titleKey: 'account.pages.profile.helpTitle', rows: pick(HELP_ITEM_IDS) },
        { id: 'discover', titleKey: 'account.pages.profile.discoverTitle', rows: doors },
        { id: 'admin', rows: adminRows }
    ];
    return sections.filter((section) => section.rows.length > 0);
}
