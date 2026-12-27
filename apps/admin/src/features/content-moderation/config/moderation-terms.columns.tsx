import type { TranslationKey } from '@repo/i18n';
import type { ContentModerationTerm } from '@repo/schemas';
import { PermissionEnum } from '@repo/schemas';
import { createElement, Fragment } from 'react';
import { DeletedRowBadge } from '@/components/entity-list/DeletedRowBadge';
import { RestoreRowButton } from '@/components/entity-list/RestoreRowButton';
import type { ColumnConfig } from '@/components/entity-list/types';
import { BadgeCell } from '@/components/table/cells';
import { BadgeColor } from '@/components/table/DataTable';
import { useRestoreModerationTerm } from '../hooks/useModerationTermQuery';

/** Enabled flag of a live term, with the same look the old badge column rendered. */
const ENABLED_OPTIONS = [
    { value: 'true', label: '✓', color: BadgeColor.GREEN },
    { value: 'false', label: '✗', color: BadgeColor.RED }
] as const;

/**
 * Column definitions for the moderation terms data table.
 * Returns ColumnConfig[] (not TanStack ColumnDef[]) to satisfy EntityConfig.createColumns.
 */
export function createModerationTermColumns(
    t: (key: TranslationKey) => string
): ColumnConfig<ContentModerationTerm>[] {
    return [
        {
            id: 'term',
            accessorKey: 'term',
            header: t('content-moderation.terms.columns.term'),
            enableSorting: true
        },
        {
            id: 'kind',
            accessorKey: 'kind',
            header: t('content-moderation.terms.columns.kind'),
            enableSorting: true,
            columnType: 'badge' as never,
            badgeOptions: [
                {
                    value: 'word',
                    label: t('content-moderation.terms.kinds.word'),
                    color: BadgeColor.BLUE
                },
                {
                    value: 'domain',
                    label: t('content-moderation.terms.kinds.domain'),
                    color: BadgeColor.PURPLE
                }
            ]
        },
        {
            id: 'category',
            accessorKey: 'category',
            header: t('content-moderation.terms.columns.category'),
            enableSorting: true,
            columnType: 'badge' as never,
            badgeOptions: [
                {
                    value: 'hate',
                    label: t('content-moderation.categories.hate'),
                    color: BadgeColor.RED
                },
                {
                    value: 'sexual',
                    label: t('content-moderation.categories.sexual'),
                    color: BadgeColor.PINK
                },
                {
                    value: 'violence',
                    label: t('content-moderation.categories.violence'),
                    color: BadgeColor.RED
                },
                {
                    value: 'harassment',
                    label: t('content-moderation.categories.harassment'),
                    color: BadgeColor.ORANGE
                },
                {
                    value: 'self_harm',
                    label: t('content-moderation.categories.self_harm'),
                    color: BadgeColor.YELLOW
                },
                {
                    value: 'spam',
                    label: t('content-moderation.categories.spam'),
                    color: BadgeColor.GRAY
                },
                {
                    value: 'other',
                    label: t('content-moderation.categories.other'),
                    color: BadgeColor.SLATE
                }
            ]
        },
        {
            id: 'severity',
            accessorKey: 'severity',
            header: t('content-moderation.terms.columns.severity'),
            enableSorting: true
        },
        {
            // HOS-3814 (review M2): a deleted term is distinguished by the Deleted
            // badge in place of the enabled flag, not only by the gray row.
            id: 'enabled',
            accessorKey: 'enabled',
            header: t('content-moderation.terms.columns.enabled'),
            enableSorting: true,
            columnType: 'widget' as never,
            widgetRenderer: (row) =>
                row.deletedAt
                    ? createElement(DeletedRowBadge)
                    : createElement(BadgeCell, {
                          value: row.enabled === true ? 'true' : 'false',
                          options: ENABLED_OPTIONS
                      })
        },
        {
            id: 'createdAt',
            accessorKey: 'createdAt',
            header: t('content-moderation.terms.columns.createdAt'),
            enableSorting: true
        },
        {
            // HOS-3814 — a deleted term offers Restore; adding Delete to this list is
            // out of scope, so a live row shows nothing here. The confirmation warns
            // that a restored term filters texts again immediately.
            id: 'actions',
            accessorKey: 'id',
            header: t('admin-entities.columns.actions'),
            enableSorting: false,
            columnType: 'widget' as never,
            widgetRenderer: (row) =>
                row.deletedAt
                    ? createElement(
                          Fragment,
                          null,
                          createElement(RestoreRowButton, {
                              entityId: row.id,
                              entityName: row.term,
                              entityLabel: t(
                                  'admin-entities.entities.contentModerationTerm.singular'
                              ),
                              permission: PermissionEnum.MODERATION_TERM_RESTORE,
                              useRestoreMutation: useRestoreModerationTerm,
                              variant: 'icon',
                              entityGender: 'm',
                              confirmMessageNoteKey:
                                  'admin-entities.confirmations.restore.noteModerationTerm'
                          })
                      )
                    : null
        }
    ];
}
