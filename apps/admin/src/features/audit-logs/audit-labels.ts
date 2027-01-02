import { trans } from '@repo/i18n';

type AuditNameGroup = 'actions' | 'entities' | 'events';

/** Spanish name of a recorded code, or the code as readable words when it has none. */
function auditName({
    group,
    code
}: {
    readonly group: AuditNameGroup;
    readonly code: string;
}): string {
    const key = `admin-pages.auditChanges.${group}.${code}`;
    if (Object.hasOwn(trans.es, key)) return trans.es[key as keyof typeof trans.es];
    const words = code.replace(/[-_.]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Names an audit action or, for rows without one, the event that was recorded. */
export function auditActionLabel({ action }: { readonly action: string }): string {
    const group = Object.hasOwn(trans.es, `admin-pages.auditChanges.events.${action}`)
        ? 'events'
        : 'actions';
    return auditName({ group, code: action });
}

/** Names an audited resource. */
export function auditEntityLabel({ entity }: { readonly entity: string }): string {
    return auditName({ group: 'entities', code: entity });
}
