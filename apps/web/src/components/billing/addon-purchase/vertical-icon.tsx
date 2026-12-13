import { resolveSubscriptionVerticalIcon } from '@/lib/billing/subscription-vertical-icon';

/**
 * The icon of a vertical for an add-on picker OptionCard tile (HOS-2892): the same icon
 * the subscription cards of «Plan» show for that vertical. Decorative.
 *
 * @param input - The vertical slug, as the API sends it.
 * @returns The vertical's icon element.
 */
export function renderVerticalIcon({ vertical }: { readonly vertical: string }) {
    const Icon = resolveSubscriptionVerticalIcon({ vertical });
    return (
        <Icon
            size={20}
            aria-hidden={true}
        />
    );
}
