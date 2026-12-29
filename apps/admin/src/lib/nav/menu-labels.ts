/**
 * menu-labels — the menu names of the live IA config, ready to use (HOS-4182).
 *
 * @module lib/nav/menu-labels
 * @see apps/admin/src/lib/nav/menu-label-index.ts — how the names are derived
 */

import { resolveLabel } from '@/config/ia/primitives';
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

/** Input of {@link createActionTitle}. */
export interface CreateActionTitleInput {
    /** The id of the action in the IA config, e.g. `newPartner`. */
    readonly id: string;
}

/**
 * The title of a creation screen: the name of the create action that opens it.
 *
 * @param input - {@link CreateActionTitleInput}.
 * @returns The action name, or an empty string when there is no such action.
 */
export function createActionTitle({ id }: CreateActionTitleInput): string {
    const action = validatedConfig.createActions[id];
    return action ? resolveLabel({ label: action.label }) : '';
}
