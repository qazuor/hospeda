import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import type { z } from 'zod';
import { resolveMySubscriptionVerticalLabelKey } from '@/lib/billing/my-subscription-summary';
import { getPlanName } from '@/lib/billing/plan-name';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { PlanSummary, StatusPill } from './ui';

type Grants = NonNullable<z.infer<typeof OwnSubscriptionsResponseSchema>['permanentGrants']>;

/** Displays each live grant anchor without payment or subscription actions. */
export function GrantedPlans({
    grants,
    locale
}: {
    readonly grants: Grants;
    readonly locale: SupportedLocale;
}) {
    const t = createT(locale);
    return grants.map(({ vertical, plan, reason }) => (
        <PlanSummary
            key={vertical}
            name={getPlanName({ plan, t })}
            scope={t(resolveMySubscriptionVerticalLabelKey({ vertical }))}
            status={
                <StatusPill tone="success">{t('account.subscription.mine.granted')}</StatusPill>
            }
        >
            {reason ? <p>{reason}</p> : null}
        </PlanSummary>
    ));
}
