/**
 * @file subscription-vertical-icon.ts
 * @description The icon of each business vertical on the billing cards of Mi cuenta
 * (HOS-2892): the subscription cards of «Plan» and the add-on target and subscription
 * pickers of «Complementos». The business verticals reuse the icons of the «Administrar …»
 * shortcuts (`BUSINESS_SHORTCUTS`), so a vertical keeps one icon across the account;
 * the tourist VIP plan takes the crown. An unknown vertical falls back to the card.
 *
 * @module lib/billing/subscription-vertical-icon
 */

import {
    BuildingIcon,
    CompassIcon,
    CreditCardIcon,
    CrownIcon,
    type IconProps,
    StarIcon,
    VenueIcon
} from '@repo/icons';
import type { VerticalEnum } from '@repo/schemas';
import type { ComponentType } from 'react';

/** Icon component of each business vertical. */
export const SUBSCRIPTION_VERTICAL_ICON: Readonly<
    Record<`${VerticalEnum}`, ComponentType<IconProps>>
> = {
    accommodation: BuildingIcon,
    venue: VenueIcon,
    experience: CompassIcon,
    tourist: CrownIcon,
    partner: StarIcon
};

/**
 * Resolve a vertical (as the API sends it, a plain string) to its icon component.
 *
 * @param input - The vertical slug.
 * @returns The vertical's icon, or the credit card for an unknown vertical.
 */
export function resolveSubscriptionVerticalIcon({
    vertical
}: {
    readonly vertical: string;
}): ComponentType<IconProps> {
    return Object.hasOwn(SUBSCRIPTION_VERTICAL_ICON, vertical)
        ? SUBSCRIPTION_VERTICAL_ICON[vertical as `${VerticalEnum}`]
        : CreditCardIcon;
}
