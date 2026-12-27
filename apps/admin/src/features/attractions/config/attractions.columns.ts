import { EditIcon } from '@repo/icons';
import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { createElement, Fragment } from 'react';
import { AttractionIconCell } from '@/components/entity-list/AttractionIconCell';
import { DeletedRowBadge } from '@/components/entity-list/DeletedRowBadge';
import { DeleteRowButton } from '@/components/entity-list/DeleteRowButton';
import {
    type InlineStateOption,
    InlineStateSelectCell
} from '@/components/entity-list/InlineStateSelectCell';
import { RestoreRowButton } from '@/components/entity-list/RestoreRowButton';
import type { ColumnConfig, ColumnTFunction } from '@/components/entity-list/types';
import { WeightBarCell } from '@/components/entity-list/WeightBarCell';
import { BadgeColor, ColumnType, EntityType } from '@/components/table/DataTable';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import {
    useDeleteAttractionMutation,
    useRestoreAttractionMutation,
    useUpdateAttractionMutation
} from '../hooks/useAttractionQuery';
import type { Attraction } from '../schemas/attractions.schemas';

const LIFECYCLE_OPTIONS = (t: ColumnTFunction): ReadonlyArray<InlineStateOption> => [
    {
        value: 'DRAFT',
        label: t('admin-entities.states.lifecycle.draft'),
        color: BadgeColor.GRAY
    },
    {
        value: 'ACTIVE',
        label: t('admin-entities.states.lifecycle.active'),
        color: BadgeColor.GREEN
    },
    {
        value: 'ARCHIVED',
        label: t('admin-entities.states.lifecycle.archived'),
        color: BadgeColor.ORANGE
    }
];

export const createAttractionsColumns = (
    t: ColumnTFunction
): readonly ColumnConfig<Attraction>[] => [
    {
        id: 'name',
        header: t('admin-entities.columns.name'),
        accessorKey: 'name',
        enableSorting: true,
        columnType: ColumnType.ENTITY,
        entityOptions: {
            entityType: EntityType.ATTRACTION,
            color: BadgeColor.TEAL
        },
        linkHandler: (row) =>
            row.id
                ? {
                      to: ADMIN_ROUTES.attractions.detail,
                      params: { id: row.id }
                  }
                : undefined
    },
    {
        id: 'slug',
        header: t('admin-entities.columns.slug'),
        accessorKey: 'slug',
        enableSorting: true,
        columnType: ColumnType.STRING
    },
    {
        id: 'description',
        header: t('admin-entities.columns.description'),
        accessorKey: 'description',
        enableSorting: false,
        columnType: ColumnType.STRING
    },
    {
        id: 'icon',
        header: t('admin-entities.columns.icon'),
        accessorKey: 'icon',
        enableSorting: false,
        columnType: ColumnType.WIDGET,
        widgetRenderer: (row) => createElement(AttractionIconCell, { iconSlug: row.icon })
    },
    {
        id: 'isBuiltin',
        header: t('admin-entities.columns.builtIn'),
        accessorKey: 'isBuiltin',
        enableSorting: true,
        columnType: ColumnType.BOOLEAN
    },
    {
        id: 'displayWeight',
        header: t('admin-entities.columns.weight'),
        accessorKey: 'displayWeight',
        enableSorting: true,
        columnType: ColumnType.WIDGET,
        widgetRenderer: (row) => createElement(WeightBarCell, { value: row.displayWeight })
    },
    {
        id: 'destinationCount',
        header: t('admin-entities.columns.destinationsCount'),
        accessorKey: 'destinationCount',
        enableSorting: false,
        columnType: ColumnType.NUMBER
    },
    {
        id: 'lifecycleState',
        header: t('admin-entities.columns.status'),
        accessorKey: 'lifecycleState',
        enableSorting: true,
        columnType: ColumnType.WIDGET,
        widgetRenderer: (row) =>
            row.deletedAt
                ? createElement(DeletedRowBadge)
                : createElement(InlineStateSelectCell<Partial<Attraction>>, {
                      entityId: row.id,
                      entityName: row.name,
                      entityLabelKey: 'admin-entities.entities.attraction.singular',
                      field: 'lifecycleState',
                      currentValue: row.lifecycleState,
                      successMessageKey: 'admin-entities.messages.stateChanged',
                      options: LIFECYCLE_OPTIONS(t),
                      permission: PermissionEnum.ATTRACTION_LIFECYCLE_CHANGE,
                      useUpdateMutation: useUpdateAttractionMutation,
                      confirmValues: ['ARCHIVED'],
                      confirmCopyKey: 'archive'
                  })
    },
    {
        id: 'createdAt',
        header: t('admin-entities.columns.createdAt'),
        accessorKey: 'createdAt',
        enableSorting: true,
        columnType: ColumnType.TIME_AGO
    },
    {
        // SPEC-117 D-CONTENT.1 — Row actions: Edit + Delete with confirmation.
        // HOS-3813 — a deleted row offers Restore instead of Delete, gated by
        // ATTRACTION_RESTORE, the permission the restore route and the service ask for.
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
                        to: ADMIN_ROUTES.attractions.edit as never,
                        params: { id: row.id } as never,
                        className:
                            'inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground',
                        'aria-label': t('admin-entities.actions.edit')
                    } as never,
                    createElement(EditIcon, { size: 16 })
                ),
                row.deletedAt
                    ? createElement(RestoreRowButton, {
                          entityId: row.id,
                          entityName: row.name,
                          entityLabel: t('admin-entities.entities.attraction.singular'),
                          permission: PermissionEnum.ATTRACTION_RESTORE,
                          useRestoreMutation: useRestoreAttractionMutation,
                          variant: 'icon',
                          entityGender: 'f'
                      })
                    : createElement(DeleteRowButton, {
                          entityId: row.id,
                          entityName: row.name,
                          entityLabel: t('admin-entities.entities.attraction.singular'),
                          permission: PermissionEnum.ATTRACTION_DELETE,
                          useDeleteMutation: useDeleteAttractionMutation,
                          variant: 'icon',
                          entityGender: 'f'
                      })
            )
    }
];
