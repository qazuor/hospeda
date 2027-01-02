import type { EntityRef as EntityRefValue } from '@repo/schemas';
import { EntityRef, EntityRefText } from '@/components/entity-ref/EntityRef';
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
    readonly customer: Omit<TrialRow['customer'], 'email'> & { readonly email: string | null };
    readonly subscriptionId?: string;
    readonly stale: boolean;
}) {
    const { t } = useTranslations();
    const entity: EntityRefValue = {
        type: subscriptionId ? 'subscription' : 'user',
        id: subscriptionId ?? customer.id,
        // A deleted account does not delete its subscription: that link stays.
        status: customer.deleted && !subscriptionId ? 'deleted' : 'ok',
        name:
            insightLabel(customer.displayName) ??
            insightLabel(customer.email) ??
            t('admin-billing.insights.noData'),
        context: []
    };
    return stale ? <EntityRefText entity={entity} /> : <EntityRef entity={entity} />;
}
