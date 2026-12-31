import type { TranslationKey } from '@repo/i18n';
import type { ContentModerationTerm } from '@repo/schemas';
import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { createElement, Fragment } from 'react';
import { DeletedRowBadge } from '@/components/entity-list/DeletedRowBadge';
import { DeleteRowButton } from '@/components/entity-list/DeleteRowButton';
import { RestoreRowButton } from '@/components/entity-list/RestoreRowButton';
import type { ColumnConfig } from '@/components/entity-list/types';
import { BadgeCell } from '@/components/table/cells';
import { BadgeColor, ColumnType } from '@/components/table/DataTable';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useDeleteModerationTerm, useRestoreModerationTerm } from '../hooks/useModerationTermQuery';

function LiveTermActions({
    row,
    t
}: {
    readonly row: ContentModerationTerm;
    readonly t: (key: TranslationKey) => string;
}) {
    const canEdit = useHasPermission(PermissionEnum.MODERATION_TERM_UPDATE);
    return (
        <div className="flex items-center gap-2">
            {canEdit ? (
                <Link
                    to="/plataforma/moderacion/terminos/$id/edit"
                    params={{ id: row.id }}
                    className="text-primary underline"
                >
                    {t('admin-entities.actions.edit')}
                </Link>
            ) : null}
            <DeleteRowButton
                entityId={row.id}
                entityName={row.term}
                entityLabel={t('admin-entities.entities.contentModerationTerm.singular')}
                permission={PermissionEnum.MODERATION_TERM_DELETE}
                useDeleteMutation={useDeleteModerationTerm}
                variant="icon"
                entityGender="m"
            />
        </div>
    );
}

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
            linkHandler: (row) => ({ to: `${ADMIN_ROUTES.moderationTerms.list}/${row.id}` }),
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
            columnType: ColumnType.DATE,
            enableSorting: true
        },
        {
            // Restoring a deleted term filters texts again immediately.
            id: 'actions',
            accessorKey: 'id',
            header: t('admin-entities.columns.actions'),
            enableSorting: false,
            columnType: 'widget' as never,
            widgetRenderer: (row) =>
                row.deletedAt ? (
                    createElement(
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
                ) : (
                    <LiveTermActions
                        row={row}
                        t={t}
                    />
                )
        }
    ];
}
