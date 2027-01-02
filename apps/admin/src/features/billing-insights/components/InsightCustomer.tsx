import type { EntityRef as EntityRefValue } from '@repo/schemas';
import { EntityRef, EntityRefText } from '@/components/entity-ref/EntityRef';
import { isPseudonymizedEmail } from '@/features/users/utils/is-pseudonymized-email';
import { useTranslations } from '@/hooks/use-translations';
import type { TrialRow } from '../hooks/useTrials';

const uuid = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/i;

/** Accepts human-readable labels without echoing internal IDs. */
export function insightLabel(value: string | null) {
    return value?.trim() && !uuid.test(value) ? value.trim() : null;
}

/** Uses the customer identity as the label, and opens the requested entity. */
export function InsightCustomer({
    customer,
    subscriptionId,
    stale
}: {
    readonly customer: Omit<TrialRow['customer'], 'email' | 'internal'> & {
        readonly email: string | null;
    };
    readonly subscriptionId?: string;
    readonly stale: boolean;
}) {
    const { t } = useTranslations();
    // The stored data of a closed account are placeholders, not a name.
    const closed = isPseudonymizedEmail({ email: customer.email });
    const deleted = customer.deleted || closed;
    const known = closed
        ? null
        : (insightLabel(customer.displayName) ?? insightLabel(customer.email));
    const nameOf = () => {
        if (!deleted) return known ?? t('admin-billing.insights.noData');
        if (!subscriptionId) return known;
        return known
            ? t('admin-common.entityRef.types.user.deleted', { name: known })
            : t('admin-common.entityRef.types.user.deletedUnnamed');
    };
    const entity: EntityRefValue = {
        type: subscriptionId ? 'subscription' : 'user',
        id: subscriptionId ?? customer.id,
        // A deleted account does not delete its subscription: the link stays and the name says it.
        status: deleted && !subscriptionId ? 'deleted' : 'ok',
        name: nameOf(),
        context: []
    };
    return stale ? <EntityRefText entity={entity} /> : <EntityRef entity={entity} />;
}
