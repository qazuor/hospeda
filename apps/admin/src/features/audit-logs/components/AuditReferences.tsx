import type { AuditLogEntry, EntityRefType } from '@repo/schemas';
import { createContext, type ReactNode, useContext } from 'react';
import { z } from 'zod';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { useEntityRefs } from '@/hooks/use-entity-refs';
import { useTranslations } from '@/hooks/use-translations';
import { auditEntityLabel } from '../audit-labels';

const targetTypes: Readonly<Partial<Record<string, EntityRefType>>> = {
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
};

type AuditRow = Pick<AuditLogEntry, 'actorId' | 'targetId' | 'entity'>;
const uuid = z.uuid();

function identityOf({ row, field }: { row: AuditRow; field: 'actor' | 'target' }) {
    if (field === 'actor') return row.actorId ? { type: 'user' as const, id: row.actorId } : null;
    const type =
        row.entity && Object.hasOwn(targetTypes, row.entity) ? targetTypes[row.entity] : undefined;
    return type && row.targetId && uuid.safeParse(row.targetId).success
        ? { type, id: row.targetId }
        : null;
}

const AuditRefs = createContext<ReturnType<typeof useEntityRefs> | null>(null);

/** Resolves supported references for the whole visible audit or security page. */
export function AuditReferences({
    rows,
    children,
    includeActors = true
}: {
    readonly rows: readonly AuditRow[];
    readonly children: ReactNode;
    readonly includeActors?: boolean;
}) {
    const refs = rows.flatMap((row) => {
        const target = identityOf({ row, field: 'target' });
        const actor = includeActors ? identityOf({ row, field: 'actor' }) : null;
        return [actor, target].filter((ref) => ref !== null);
    });
    const resolution = useEntityRefs({ refs });
    return <AuditRefs.Provider value={resolution}>{children}</AuditRefs.Provider>;
}

/** Presents the resolved name without treating an unknown audit target as a live entity. */
export function AuditReferenceCell({
    row,
    field
}: {
    readonly row: AuditRow;
    readonly field: 'actor' | 'target';
}) {
    const { t } = useTranslations();
    const resolution = useContext(AuditRefs);
    const identity = identityOf({ row, field });
    if (!identity)
        return field === 'target' && row.entity
            ? auditEntityLabel({ entity: row.entity })
            : t('admin-common.states.noData');
    if (resolution?.loadError) return <EntityRef loadError={resolution.loadError} />;
    const entity = resolution?.refFor(identity);
    return entity ? <EntityRef entity={entity} /> : t('admin-common.listStates.loading');
}
