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

/** What the billing reads say about a customer; not all of them say if it was deleted. */
interface CustomerFacts {
    readonly displayName: string | null;
    readonly email: string | null;
    readonly deleted?: boolean;
}

/** The stored data of a closed account are placeholders, not a name. */
function readCustomer({ displayName, email, deleted = false }: CustomerFacts) {
    if (isPseudonymizedEmail({ email })) return { name: null, deleted: true };
    return { name: insightLabel(displayName) ?? insightLabel(email), deleted };
}

/** The customer in words, saying when the account was deleted, or `null` when nothing is known. */
export function customerLabel({
    customer,
    t
}: {
    readonly customer: CustomerFacts;
    readonly t: ReturnType<typeof useTranslations>['t'];
}) {
    const { name, deleted } = readCustomer(customer);
    if (!deleted) return name;
    return name
        ? t('admin-common.entityRef.types.user.deleted', { name })
        : t('admin-common.entityRef.types.user.deletedUnnamed');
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
    const { name, deleted } = readCustomer(customer);
    const entity: EntityRefValue = {
        type: subscriptionId ? 'subscription' : 'user',
        id: subscriptionId ?? customer.id,
        // A deleted account does not delete its subscription: the link stays and the name says it.
        status: deleted && !subscriptionId ? 'deleted' : 'ok',
        // Without a subscription the reference itself says the account was deleted.
        name:
            deleted && !subscriptionId
                ? name
                : (customerLabel({ customer, t }) ?? t('admin-billing.insights.noData')),
        context: []
    };
    return stale ? <EntityRefText entity={entity} /> : <EntityRef entity={entity} />;
}
