import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import type { z } from 'zod';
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
    return grants.map(({ vertical, plan }) => (
        <PlanSummary
            key={vertical}
            name={getPlanName({ plan, t })}
            status={
                <StatusPill tone="success">{t('account.subscription.mine.granted')}</StatusPill>
            }
        />
    ));
}
