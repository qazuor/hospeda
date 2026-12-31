/**
 * @file unit-pages.ts
 * @description The addresses of the pages that add and edit a group of units (HOS-55), and what
 * each one shows.
 */

import {
    type OwnerListedUnitGroup,
    type OwnerUnits,
    PriceCurrencyEnum,
    PriceCurrencyEnumSchema
} from '@repo/schemas';
import type { ApiResult } from '@/lib/api/types';
import type { SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';

/** The id in the address of the page that adds a group. */
const NEW_GROUP_ID = 'nueva';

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
    groupId = NEW_GROUP_ID,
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

/** What the page of a group shows. */
export type UnitGroupPageView =
    | { readonly kind: 'create'; readonly groups: readonly OwnerListedUnitGroup[] }
    | {
          readonly kind: 'edit';
          readonly group: OwnerListedUnitGroup;
          readonly groups: readonly OwnerListedUnitGroup[];
      }
    /** Missing, deleted or of another listing: the three are told the same way. */
    | { readonly kind: 'notFound' }
    /** The units could not be read, which says nothing of the group. */
    | { readonly kind: 'failed' };

/**
 * Decides what the page of a group shows. A group is looked for only among the ones of the listing
 * in the address, so the id of another listing's group is one that does not exist.
 *
 * @param input.groupId - The id in the address
 * @param input.units - What the API answered about the units of the listing
 */
export function resolveUnitGroupPage({
    groupId,
    units
}: {
    readonly groupId: string | undefined;
    readonly units: ApiResult<OwnerUnits>;
}): UnitGroupPageView {
    if (!units.ok) return { kind: units.error.status === 404 ? 'notFound' : 'failed' };
    const { groups } = units.data;
    if (groupId === NEW_GROUP_ID) return { kind: 'create', groups };
    const group = groups.find(({ id }) => id === groupId);
    return group ? { kind: 'edit', group, groups } : { kind: 'notFound' };
}

/**
 * The currency of the prices of a group. Every group of a listing shares it, so it is never chosen
 * here: the first one takes the currency the listing has.
 *
 * @param input.view - What the page shows
 * @param input.listingCurrency - The currency of the listing, if it has one
 */
export function resolveUnitGroupCurrency({
    view,
    listingCurrency
}: {
    readonly view: Extract<UnitGroupPageView, { readonly kind: 'create' | 'edit' }>;
    readonly listingCurrency: string | null;
}): PriceCurrencyEnum {
    const shared = view.kind === 'edit' ? view.group : view.groups[0];
    if (shared) return shared.currency;
    const listing = PriceCurrencyEnumSchema.safeParse(listingCurrency);
    return listing.success ? listing.data : PriceCurrencyEnum.ARS;
}
