/**
 * @file SubscriptionPlanName.client.tsx
 * @description The subtitle of the «Suscripción» row in Mi perfil › Mis datos
 * (HOS-2756 section 6.4): the account's current paid plans, when there are
 * any. A tiny island over the same source the desktop `UserMenu` badge reads
 * (`useTouristMenuPlan` / `readMenuPlan`); it renders NOTHING while loading, for
 * a free account, or when the read fails, so it never shows invented data.
 *
 * @module components/account/SubscriptionPlanName
 */

import { resolveMenuPlanSubtitle } from '@/components/shared/navigation/menu-plan-subtitle';
import { useTouristMenuPlan } from '@/components/shared/navigation/use-tourist-menu-plan';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

/** Props of {@link SubscriptionPlanName}. */
export interface SubscriptionPlanNameProps {
    /** The signed-in user's id (keys the plan read to the account). */
    readonly account: string;
    /** Page locale. */
    readonly locale: SupportedLocale;
}

/**
 * The current plan name, or nothing.
 *
 * @param props - See {@link SubscriptionPlanNameProps}.
 * @returns The plan name text, or `null` when there is no paid plan to show.
 */
export function SubscriptionPlanName({ account, locale }: SubscriptionPlanNameProps) {
    const plan = useTouristMenuPlan({ account, open: true });
    if (!plan || (!plan.paid && !plan.businessPlans?.length)) return null;
    const { t } = createTranslations(locale);
    return (
        <span data-subscription-plan-name="">{resolveMenuPlanSubtitle({ plan, locale, t })}</span>
    );
}
