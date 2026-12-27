import { EditIcon } from '@repo/icons';
import { LifecycleStatusEnum, PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { createElement, Fragment } from 'react';
import { DeletedRowBadge } from '@/components/entity-list/DeletedRowBadge';
import { DeleteRowButton } from '@/components/entity-list/DeleteRowButton';
import {
    type InlineStateOption,
    InlineStateSelectCell
} from '@/components/entity-list/InlineStateSelectCell';
import { MailLinkCell } from '@/components/entity-list/MailLinkCell';
import { RestoreRowButton } from '@/components/entity-list/RestoreRowButton';
import { SocialNetworksCell } from '@/components/entity-list/SocialNetworksCell';
import type { ColumnConfig, ColumnTFunction } from '@/components/entity-list/types';
import { WhatsAppLinkCell } from '@/components/entity-list/WhatsAppLinkCell';
import { BadgeColor, ColumnType, EntityType } from '@/components/table/DataTable';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import {
    useDeleteEventOrganizerMutation,
    useRestoreEventOrganizerMutation,
    useUpdateEventOrganizerMutation
} from '../hooks/useEventOrganizerQuery';
import type { EventOrganizer } from '../schemas/event-organizers.schemas';

const LIFECYCLE_OPTIONS = (t: ColumnTFunction): ReadonlyArray<InlineStateOption> => [
    {
        value: LifecycleStatusEnum.DRAFT,
        label: t('admin-entities.states.lifecycle.draft'),
        color: BadgeColor.GRAY
    },
    {
        value: LifecycleStatusEnum.ACTIVE,
        label: t('admin-entities.states.lifecycle.active'),
        color: BadgeColor.GREEN
    },
    {
        value: LifecycleStatusEnum.ARCHIVED,
        label: t('admin-entities.states.lifecycle.archived'),
        color: BadgeColor.ORANGE
    }
];

/**
 * Creates column configuration for event organizers list
 */
export const createEventOrganizersColumns = (
    t: ColumnTFunction
): readonly ColumnConfig<EventOrganizer>[] =>
    [
        {
            id: 'name',
            header: t('admin-entities.columns.name'),
            accessorKey: 'name',
            enableSorting: true,
            columnType: ColumnType.ENTITY,
            entityOptions: { entityType: EntityType.EVENT_ORGANIZER },
            linkHandler: (row) => ({ to: `${ADMIN_ROUTES.eventOrganizers.list}/${row.id}` }),
            startVisibleOnTable: true,
            startVisibleOnGrid: true
        },
        {
            id: 'logo',
            header: t('admin-entities.columns.logo'),
            accessorKey: 'logo',
            enableSorting: false,
            columnType: ColumnType.IMAGE,
            startVisibleOnTable: true,
            startVisibleOnGrid: true
        },
        {
            id: 'email',
            header: t('admin-entities.columns.email'),
            accessorKey: 'contactInfo.personalEmail',
            enableSorting: false,
            columnType: ColumnType.WIDGET,
            widgetRenderer: (row) =>
                createElement(MailLinkCell, {
                    email: row.contactInfo?.personalEmail ?? row.contactInfo?.workEmail
                }),
            startVisibleOnTable: true,
            startVisibleOnGrid: true
        },
        {
            id: 'phone',
            header: t('admin-entities.columns.phone'),
            accessorKey: 'contactInfo.mobilePhone',
            enableSorting: false,
            columnType: ColumnType.WIDGET,
            widgetRenderer: (row) =>
                createElement(WhatsAppLinkCell, { phone: row.contactInfo?.mobilePhone }),
            startVisibleOnTable: false,
            startVisibleOnGrid: false
        },
        {
            id: 'website',
            header: t('admin-entities.columns.website'),
            accessorKey: 'contactInfo.website',
            enableSorting: false,
            columnType: ColumnType.LINK,
            linkHandler: (row) => {
                const website = row.contactInfo?.website;
                if (website) {
                    return { to: website };
                }
                return undefined;
            },
            startVisibleOnTable: false,
            startVisibleOnGrid: false
        },
        {
            id: 'social',
            header: t('admin-entities.columns.socialNetworks'),
            accessorKey: 'socialNetworks',
            enableSorting: false,
            columnType: ColumnType.WIDGET,
            widgetRenderer: (row) =>
                createElement(SocialNetworksCell, { social: row.socialNetworks }),
            startVisibleOnTable: true,
            startVisibleOnGrid: true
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
                    : createElement(InlineStateSelectCell<Partial<EventOrganizer>>, {
                          entityId: row.id,
                          entityName: row.name,
                          entityLabelKey: 'admin-entities.entities.eventOrganizer.singular',
                          field: 'lifecycleState',
                          currentValue: row.lifecycleState,
                          successMessageKey: 'admin-entities.messages.stateChanged',
                          options: LIFECYCLE_OPTIONS(t),
                          permission: PermissionEnum.EVENT_ORGANIZER_LIFECYCLE_CHANGE,
                          useUpdateMutation: useUpdateEventOrganizerMutation,
                          confirmValues: ['ARCHIVED'],
                          confirmCopyKey: 'archive'
                      }),
            startVisibleOnTable: true,
            startVisibleOnGrid: true
        },
        {
            id: 'createdAt',
            header: t('admin-entities.columns.createdAt'),
            accessorKey: 'createdAt',
            enableSorting: true,
            columnType: ColumnType.TIME_AGO,
            startVisibleOnTable: true,
            startVisibleOnGrid: false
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
                            to: ADMIN_ROUTES.eventOrganizers.edit as never,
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
                              entityLabel: t('admin-entities.entities.eventOrganizer.singular'),
                              permission: PermissionEnum.EVENT_ORGANIZER_RESTORE,
                              useRestoreMutation: useRestoreEventOrganizerMutation,
                              variant: 'icon',
                              entityGender: 'm'
                          })
                        : createElement(DeleteRowButton, {
                              entityId: row.id,
                              entityName: row.name,
                              entityLabel: t('admin-entities.entities.eventOrganizer.singular'),
                              permission: PermissionEnum.EVENT_ORGANIZER_DELETE,
                              useDeleteMutation: useDeleteEventOrganizerMutation,
                              variant: 'icon',
                              entityGender: 'm'
                          })
                )
        }
    ] as const;
