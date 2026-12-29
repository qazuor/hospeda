/**
 * menu-labels — the menu names of the live IA config, ready to use (HOS-4182).
 *
 * @module lib/nav/menu-labels
 * @see apps/admin/src/lib/nav/menu-label-index.ts — how the names are derived
 */

import { validatedConfig } from '@/config/ia/validate';
import { menuLabelIndex } from './menu-label-index';

/** `route → menu name` of the validated IA config. */
export const MENU_LABELS = menuLabelIndex({ config: validatedConfig });

/** Input of {@link menuTitle}. */
export interface MenuTitleInput {
    /** The address of the screen, as its menu entry declares it. */
    readonly route: string;
}

/**
 * The title of a screen: the name its menu entry has, so renaming the entry renames the page.
 *
 * @param input - {@link MenuTitleInput}.
 * @returns The menu name, or an empty string when the menu has no such entry.
 */
export function menuTitle({ route }: MenuTitleInput): string {
    return MENU_LABELS.get(route) ?? '';
}
