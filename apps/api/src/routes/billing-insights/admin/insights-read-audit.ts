import { AuditEventType, auditLog } from '../../../utils/audit-logger';

/** Records a staff read of a billing insights collection. */
export function auditInsightsRead({
    actor,
    resourceType
}: {
    readonly actor: { readonly id: string };
    readonly resourceType: string;
}): void {
    auditLog({
        auditEvent: AuditEventType.BILLING_READ,
        actorId: actor.id,
        resourceType,
        resourceId: 'list',
        metadata: { subjectId: null }
    });
}
