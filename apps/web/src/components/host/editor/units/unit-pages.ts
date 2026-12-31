/**
 * @file unit-pages.ts
 * @description The addresses of the pages that add and edit a group of units (HOS-55).
 */

import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/**
 * Whether the pages that add and edit a group exist. While they do not, the unit list shows their
 * buttons disabled instead of linking to a 404. The leaf that writes them (U7.6) turns this on.
 */
export const UNIT_GROUP_PAGES_READY = false;

/**
 * The address of the page that adds a group, or of the one that edits a group.
 *
 * @param input.locale - Page locale
 * @param input.accommodationId - The complex or hotel
 * @param input.groupId - The group to edit. Without it, the page that adds one
 * @param input.field - The field of the group to open the page at
 */
export function buildUnitGroupUrl({
    locale,
    accommodationId,
    groupId = 'nueva',
    field
}: {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    readonly groupId?: string;
    readonly field?: string;
}): string {
    const url = buildUrl({
        locale,
        path: `mi-cuenta/propiedades/${accommodationId}/editar/unidades/${groupId}`
    });
    return field ? `${url}#${field}` : url;
}
