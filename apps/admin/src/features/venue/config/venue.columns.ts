/**
 * @file venue.columns.ts
 * Column factory for the venue admin list page.
 *
 * Mirrors the host-trades columns pattern.  Each column receives a translation
 * function so headers are localised at render time.
 */

import type { TranslationKey } from '@repo/i18n';
import { EditIcon } from '@repo/icons';
import { PermissionEnum, PriceRangeEnum, VenueTypeEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { createElement, Fragment } from 'react';
import { InlineVerifiedCell } from '@/components/entity-list/InlineVerifiedCell';
import type { ColumnConfig, ColumnTFunction } from '@/components/entity-list/types';
import { BadgeColor, ColumnType, EntityType } from '@/components/table/DataTable';
import { getPublicationStatusBadgeOptions } from '@/features/listing/config/publication-status-options';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useVerifyVenueMutation } from '../hooks/useVenueQuery';
import type { VenueListItem } from './venue.config';
import { getVenueBusinessLineOptions, hasBusinessLineChoice } from './venue-business-lines';

// ---------------------------------------------------------------------------
// Badge label maps
// ---------------------------------------------------------------------------

/** Spanish labels for each PriceRangeEnum value. */
const PRICE_RANGE_LABELS: Record<PriceRangeEnum, string> = {
    [PriceRangeEnum.BUDGET]: 'Económico',
    [PriceRangeEnum.MID]: 'Intermedio',
    [PriceRangeEnum.HIGH]: 'Elevado',
    [PriceRangeEnum.PREMIUM]: 'Premium'
};

/** Badge colour mapping per venue type. */
const TYPE_BADGE_OPTIONS = Object.values(VenueTypeEnum).map((value) => ({
    value,
    label: `admin-entities.venue.types.${value}`,
    color: BadgeColor.ORANGE
}));

/** Badge colour mapping per price-range tier. */
const PRICE_RANGE_BADGE_OPTIONS = Object.values(PriceRangeEnum).map((value) => ({
    value,
    label: PRICE_RANGE_LABELS[value] ?? value,
    color: BadgeColor.TEAL
}));

/** Builds the business-line column, or nothing when the vertical offers one line. */
const buildBusinessLineColumns = (t: ColumnTFunction): ColumnConfig<VenueListItem>[] => {
    const options = getVenueBusinessLineOptions({ t });
    if (!hasBusinessLineChoice({ options })) return [];

    return [
        {
            id: 'businessLines',
            header: t('admin-entities.venue.columns.businessLines'),
            accessorKey: 'businessLines',
            enableSorting: false,
            columnType: ColumnType.WIDGET,
            widgetRenderer: (row: VenueListItem) => {
                const lines = row.businessLines ?? [];
                if (lines.length === 0) return '—';
                return lines
                    .map((value) => t(`venue.owner.businessLines.${value}.label` as TranslationKey))
                    .join(', ');
            }
        }
    ];
};

// ---------------------------------------------------------------------------
// Column factory
// ---------------------------------------------------------------------------

/**
 * Builds the TanStack Table column definitions for the venue admin list page.
 *
 * @param t - Translation function from `useTranslations()`
 * @returns Read-only array of column configurations
 */
export const createVenueColumns = (t: ColumnTFunction): readonly ColumnConfig<VenueListItem>[] => [
    {
        id: 'name',
        header: t('admin-entities.columns.name'),
        accessorKey: 'name',
        enableSorting: true,
        columnType: ColumnType.ENTITY,
        entityOptions: {
            entityType: EntityType.VENUE,
            color: BadgeColor.ORANGE
        },
        linkHandler: (row) =>
            row.id
                ? {
                      to: ADMIN_ROUTES.venues.detail,
                      params: { id: row.id }
                  }
                : undefined
    },
    {
        id: 'type',
        header: t('admin-entities.columns.type'),
        accessorKey: 'type',
        enableSorting: true,
        columnType: ColumnType.BADGE,
        badgeOptions: TYPE_BADGE_OPTIONS.map((option) => ({
            ...option,
            label: t(`admin-entities.venue.types.${option.value}` as const)
        }))
    },
    ...buildBusinessLineColumns(t),
    {
        id: 'priceRange',
        header: t('admin-entities.venue.columns.priceRange'),
        accessorKey: 'priceRange',
        enableSorting: true,
        columnType: ColumnType.BADGE,
        badgeOptions: PRICE_RANGE_BADGE_OPTIONS
    },
    {
        id: 'destination',
        header: t('admin-entities.columns.destination'),
        // Show the destination NAME from the eager-loaded relation (the admin
        // list response includes `destination: { id, name, slug }`), not the raw
        // FK UUID. TanStack resolves the dot-path against the row.
        accessorKey: 'destination.name',
        enableSorting: false,
        columnType: ColumnType.STRING
    },
    {
        // Read-only: `featuredByEntitlement` is the only featuring source since
        // HOS-1419 dropped the admin-curated `is_featured` column.
        id: 'featuredByEntitlement',
        header: t('admin-entities.columns.featured'),
        accessorKey: 'featuredByEntitlement',
        enableSorting: true,
        columnType: ColumnType.BOOLEAN
    },
    {
        // HOS-3048: the admin verification badge, toggled through the dedicated verify endpoint.
        id: 'isVerified',
        header: t('admin-entities.columns.verified'),
        accessorKey: 'isVerified',
        enableSorting: true,
        columnType: ColumnType.WIDGET,
        widgetRenderer: (row) =>
            createElement(InlineVerifiedCell, {
                entityId: row.id,
                entityName: row.name,
                checked: Boolean((row as { isVerified?: boolean }).isVerified),
                permission: PermissionEnum.VENUE_VERIFY,
                useVerifyMutation: useVerifyVenueMutation,
                entityKey: 'venue'
            })
    },
    {
        id: 'owner',
        header: t('admin-entities.columns.owner'),
        // Show a readable owner label from the eager-loaded relation, not the raw
        // FK UUID. The users table has no single `name` column, so compose from
        // displayName → firstName+lastName → email (an admin-provisioned listing
        // owner may only have an email until they complete their profile).
        accessorKey: 'ownerId',
        enableSorting: false,
        columnType: ColumnType.WIDGET,
        widgetRenderer: (row) => {
            const owner = (
                row as {
                    owner?: {
                        displayName?: string | null;
                        firstName?: string | null;
                        lastName?: string | null;
                        email?: string | null;
                    };
                }
            ).owner;
            if (!owner) return '—';
            const composed =
                owner.displayName?.trim() ||
                [owner.firstName, owner.lastName].filter(Boolean).join(' ').trim() ||
                owner.email ||
                '—';
            return composed;
        }
    },
    {
        // HOS-1641: the listing's single, read-only publication state.
        id: 'publicationStatus',
        header: t('admin-entities.columns.status'),
        accessorKey: 'publicationStatus',
        enableSorting: true,
        columnType: ColumnType.BADGE,
        badgeOptions: getPublicationStatusBadgeOptions({ t })
    },
    {
        id: 'createdAt',
        header: t('admin-entities.columns.createdAt'),
        accessorKey: 'createdAt',
        enableSorting: true,
        columnType: ColumnType.TIME_AGO
    },
    {
        id: 'actions',
        header: t('admin-entities.columns.actions'),
        accessorKey: 'id',
        enableSorting: false,
        columnType: ColumnType.WIDGET,
        widgetRenderer: (row) =>
            createElement(
                Fragment,
                null,
                createElement(
                    Link,
                    {
                        to: ADMIN_ROUTES.venues.edit as never,
                        params: { id: row.id } as never,
                        className:
                            'inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground',
                        'aria-label': t('admin-entities.actions.edit')
                    } as never,
                    createElement(EditIcon, { size: 16 })
                )
            )
    }
];
