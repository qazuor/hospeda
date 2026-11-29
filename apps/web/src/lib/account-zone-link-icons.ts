/**
 * @file account-zone-link-icons.ts
 * @description Icon of each entry of the «Tus negocios» block, keyed by the
 * business group id. They are the icons of the «Administrar …» header shortcuts
 * (`BUSINESS_SHORTCUTS`), so a vertical keeps one icon across the sidebar block,
 * the user menu and the avatar sheet.
 *
 * @module lib/account-zone-link-icons
 */

import type { IconProps } from '@repo/icons';
import type { ComponentType } from 'react';
import { BUSINESS_SHORTCUTS } from '@/config/account-zones';

const SHORTCUT_ICON: Readonly<Record<string, ComponentType<IconProps>>> = Object.fromEntries(
    BUSINESS_SHORTCUTS.map((shortcut) => [shortcut.id, shortcut.icon] as const)
);

/** Business group id to the id of the shortcut that names the same vertical. */
const GROUP_TO_SHORTCUT: Readonly<Record<string, string>> = {
    anfitrion: 'accommodations',
    'comercio-venue': 'venues',
    'comercio-experience': 'experiences',
    editorial: 'editorial',
    partner: 'partner',
    proveedor: 'provider'
};

/** Business group id to its icon component (absent for an unknown id). */
export const ZONE_LINK_ICONS: Readonly<Record<string, ComponentType<IconProps>>> =
    Object.fromEntries(
        Object.entries(GROUP_TO_SHORTCUT).flatMap(([groupId, shortcutId]) => {
            const icon = SHORTCUT_ICON[shortcutId];
            return icon ? [[groupId, icon] as const] : [];
        })
    );
