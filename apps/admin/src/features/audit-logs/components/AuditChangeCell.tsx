import type { AuditLogListItem, EntityRefType } from '@repo/schemas';
import { z } from 'zod';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import { auditActionLabel, auditEntityLabel } from '../audit-labels';

const targetTypes = {
    accommodations: 'accommodation',
    experiences: 'experience',
    venues: 'venue',
    destinations: 'destination',
    events: 'event',
    posts: 'post',
    users: 'user',
    partners: 'partner',
    'host-trades': 'hostTrade',
    'billing-subscription': 'subscription'
} as const satisfies Readonly<Record<string, EntityRefType>>;

/** The six columns of the admin-change list (security events retain their own columns). */
export const auditChangeColumns = ['when', 'who', 'action', 'target', 'fields', 'result'] as const;

/** Renders one audit column from the enriched response without displaying identifiers. */
export function AuditChangeCell({
    row,
    column
}: {
    readonly row: AuditLogListItem;
    readonly column: (typeof auditChangeColumns)[number];
}) {
    const { t } = useTranslations();
    const noData = t('admin-common.states.noData');
    switch (column) {
        case 'when':
            return formatDateWithTime({ date: row.loggedAt, locale: 'es-AR' });
        case 'who': {
            if (!row.actorId) return noData;
            const name = row.actorName || row.actorEmail;
            if (!name)
                return (
                    <EntityRef
                        entity={{
                            type: 'user',
                            id: row.actorId,
                            status: 'deleted',
                            name: null,
                            context: []
                        }}
                    />
                );
            return (
                <EntityRef
                    entity={{
                        type: 'user',
                        id: row.actorId,
                        status: 'ok',
                        name,
                        context:
                            row.actorEmail && row.actorEmail !== name
                                ? [{ kind: 'text', value: row.actorEmail }]
                                : []
                    }}
                />
            );
        }
        case 'action':
            return auditActionLabel({ action: row.action ?? row.eventType });
        case 'target': {
            if (!row.entity) return noData;
            const label = auditEntityLabel({ entity: row.entity });
            const type = Object.hasOwn(targetTypes, row.entity)
                ? targetTypes[row.entity as keyof typeof targetTypes]
                : undefined;
            return type && row.targetId && z.uuid().safeParse(row.targetId).success ? (
                <EntityRef
                    entity={{
                        type,
                        id: row.targetId,
                        status: 'ok',
                        name: label,
                        context: []
                    }}
                />
            ) : (
                label
            );
        }
        case 'fields':
            return row.changedFields == null
                ? noData
                : row.changedFields.join(', ') || t('admin-pages.auditChanges.noFields');
        case 'result':
            if (!row.confirmed)
                return (
                    <span title={t('admin-pages.auditChanges.unconfirmedHelp')}>
                        {t('admin-pages.auditChanges.unconfirmed')}
                    </span>
                );
            if (row.statusCode == null) return noData;
            return t(
                row.statusCode < 400
                    ? 'admin-pages.auditChanges.success'
                    : 'admin-pages.auditChanges.failure',
                { code: row.statusCode }
            );
    }
}
