/**
 * @file SubscriptionPlanName.client.tsx
 * @description The subtitle of the «Suscripción» row in Mi perfil › Mis datos
 * (HOS-2756 section 6.4): the account's current paid plan name, when there is
 * one. A tiny island over the same source the desktop `UserMenu` badge reads
 * (`useTouristMenuPlan` / `readMenuPlan`); it renders NOTHING while loading, for
 * a free account, or when the read fails, so it never shows invented data.
 *
 * @module components/account/SubscriptionPlanName
 */

import { useTouristMenuPlan } from '@/components/shared/navigation/use-tourist-menu-plan';

/** Props of {@link SubscriptionPlanName}. */
export interface SubscriptionPlanNameProps {
    /** The signed-in user's id (keys the plan read to the account). */
    readonly account: string;
}

/**
 * The current plan name, or nothing.
 *
 * @param props - See {@link SubscriptionPlanNameProps}.
 * @returns The plan name text, or `null` when there is no paid plan to show.
 */
export function SubscriptionPlanName({ account }: SubscriptionPlanNameProps) {
    const plan = useTouristMenuPlan({ account, open: true });
    if (!plan?.paid) return null;
    return <span data-subscription-plan-name="">{plan.name}</span>;
}
