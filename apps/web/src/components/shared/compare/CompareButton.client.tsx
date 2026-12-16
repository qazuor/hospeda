/**
 * @file CompareButton.client.tsx
 * @description React island that toggles an accommodation in the client-only
 * comparison selection (SPEC-288). Follows the FavoriteButton.client.tsx
 * pattern: a circular icon button rendered inside `acc-card__actions`.
 *
 * Unlike FavoriteButton there is NO network call on toggle — the selection
 * lives entirely in the client-only compare-store (D-3). The button is shown
 * to everyone (D-4):
 * - free / anonymous users (no `can_compare_accommodations` entitlement) get an
 *   upsell toast pointing at the plans page;
 * - users already at their per-plan cap get a limit toast.
 *
 * The {@link useCompareGuard} hook owns the entitlement + limit logic; the
 * server re-validates the same cap when the comparison page hydrates.
 *
 * HOS-85 adds a `contextual` variant: a labeled add/remove control rendered in
 * the card body instead of the always-visible actions-column icon. It reads
 * {@link useCompareMode} and renders nothing (`null`) while compare mode is
 * off — including during SSR, since the server snapshot for compare mode is
 * always `false` — so it never shows in the default browsing experience.
 *
 * @module components/shared/compare/CompareButton
 */

import { ColumnIcon } from '@repo/icons';
import type { FC, MouseEvent } from 'react';
import { useCompareGuard } from '@/hooks/useCompareGuard';
import { buildCompareLimitMessage } from '@/lib/billing/compare-limit-message';
import type { CompareUpgrade } from '@/lib/billing/compare-upgrade';
import { resolvePlanGateMessage } from '@/lib/billing/plan-name-list';
import { cn } from '@/lib/cn';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { useCompareMode } from '@/store/compare-store';
import {
    type CompareVertical,
    compareKey,
    comparePagePath,
    DEFAULT_COMPARE_VERTICAL
} from '@/store/compare-verticals';
import { addToast } from '@/store/toast-store';
import styles from './CompareButton.module.css';

/**
 * Visual variant for the compare button.
 *
 * - `standalone` (default): circular icon-only button for listing cards.
 * - `compact`: smaller circular button for dense contexts (map popups).
 * - `contextual` (HOS-85): labeled add/remove control rendered in the card
 *   body, shown ONLY while compare mode ({@link useCompareMode}) is active.
 */
export type CompareButtonVariant = 'standalone' | 'compact' | 'contextual';

/** Props for the CompareButton island. */
export interface CompareButtonProps {
    /** UUID of the accommodation to toggle in the comparison list. */
    readonly accommodationId: string;
    /** Accommodation name, used for the aria-label and the compare-bar label. */
    readonly accommodationName: string;
    /** Thumbnail URL stored alongside the selection for the compare-bar preview. */
    readonly accommodationThumbnailUrl?: string;
    /** Visual variant. Defaults to `standalone`. */
    readonly variant?: CompareButtonVariant;
    /** Locale for aria-label and toast messaging. Defaults to `es`. */
    /**
     * Vertical the listing belongs to (HOS-3128). Defaults to accommodation. The
     * `accommodation*` prop names predate the venue and experience comparators
     * and carry the id/name/thumbnail of whichever listing the card shows.
     */
    readonly vertical?: CompareVertical;
    readonly locale?: SupportedLocale;
    /**
     * HOS-2554: catalog names of the plans that carry this feature, read server-side and
     * handed down (the catalog reader is server-only). Empty when it could not be read.
     */
    readonly gatePlanNames?: readonly string[];
    /** HOS-2961: catalog plans that compare more than the floor, to name in the limit toast. */
    readonly upgrades?: readonly CompareUpgrade[];
    /** Additional CSS classes forwarded to the root button element. */
    readonly className?: string;
}

/**
 * Compare toggle button for an accommodation card.
 *
 * Renders a circular button whose pressed state (`aria-pressed`) reflects
 * whether the accommodation is currently in the comparison selection. Clicking
 * delegates to {@link useCompareGuard.toggle}, then surfaces a toast based on
 * the outcome (added / removed / upsell / limit).
 *
 * @param props - {@link CompareButtonProps}
 * @returns The compare toggle button island.
 *
 * @example
 * ```astro
 * <CompareButton
 *   accommodationId={accommodation.id}
 *   accommodationName={accommodation.name}
 *   locale={locale}
 *   client:visible
 * />
 * ```
 */
export const CompareButton: FC<CompareButtonProps> = ({
    accommodationId,
    accommodationName,
    accommodationThumbnailUrl,
    variant = 'standalone',
    vertical = DEFAULT_COMPARE_VERTICAL,
    locale = 'es',
    gatePlanNames = [],
    upgrades,
    className
}) => {
    const k = (key: string): string => compareKey({ vertical, key });
    const { t, tPlural } = createTranslations(locale);
    const { isInList, isLoading, maxItems, toggle } = useCompareGuard(vertical);
    const compareMode = useCompareMode(vertical);

    const selected = isInList(accommodationId);
    const isContextual = variant === 'contextual';

    const comparePageHref = `/${locale}/${comparePagePath(vertical)}/`;
    // Compare is a tourist feature → tourist plans page, not owner plans (BETA-200).
    const pricingHref = `/${locale}/${PRICING_PAGE_PATH_BY_AUDIENCE.tourist}/`;

    const ariaLabel = selected
        ? t(k('button.removeAriaLabel'), 'Quitar de comparación', {
              name: accommodationName
          })
        : t(k('button.addAriaLabel'), 'Agregar a comparación', {
              name: accommodationName
          });

    const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
        // The button is rendered inside a card-wide <a> wrapper. Without stopping
        // propagation the click bubbles up and the browser navigates to the
        // detail page, undoing the toggle. Stop + prevent keep the user here.
        event.stopPropagation();
        event.preventDefault();

        // Defer while entitlements are still loading (guard fails closed until known).
        if (isLoading) return;

        const result = toggle(accommodationId, {
            name: accommodationName,
            thumbnailUrl: accommodationThumbnailUrl
        });

        if (result.action === 'added') {
            addToast({
                type: 'success',
                message: t(k('toast.added'), 'Agregado a la comparación'),
                action: {
                    label: t(k('toast.view'), 'Comparar ahora'),
                    href: comparePageHref
                }
            });
            return;
        }

        if (result.action === 'removed') {
            addToast({
                type: 'success',
                message: t(k('toast.removed'), 'Quitado de la comparación')
            });
            return;
        }

        // result.action === 'blocked'
        if (result.reason === 'upsell') {
            addToast({
                type: 'info',
                message: resolvePlanGateMessage({
                    keyBase: k('upsell.message'),
                    locale,
                    noPlansFallback: 'Comparar alojamientos no está incluido en tu plan actual.',
                    planNames: gatePlanNames,
                    t
                }),
                action: {
                    label: t(k('upsell.cta'), 'Ver planes'),
                    href: pricingHref
                }
            });
            return;
        }

        // result.reason === 'limit'
        const { message, action } = buildCompareLimitMessage({
            t,
            tPlural,
            maxItems,
            upgrades,
            pricingHref,
            vertical
        });
        addToast({ type: 'warning', message, ...(action && { action }) });
    };

    // The contextual variant only exists while compare mode is active. It
    // renders nothing during SSR (compare mode's server snapshot is always
    // `false`) and while browsing outside compare mode.
    if (isContextual && !compareMode) {
        return null;
    }

    return (
        <button
            type="button"
            aria-pressed={selected}
            aria-label={ariaLabel}
            aria-busy={isLoading}
            data-variant={variant}
            data-selected={selected ? 'true' : undefined}
            className={cn(isContextual ? styles.contextualButton : styles.button, className)}
            onClick={handleClick}
        >
            {isContextual ? (
                <>
                    <ColumnIcon
                        size={16}
                        weight={selected ? 'fill' : 'regular'}
                        aria-hidden="true"
                    />
                    <span>
                        {selected
                            ? t(k('button.contextualAdded'), 'Agregado')
                            : t(k('button.contextualAdd'), 'Agregar')}
                    </span>
                </>
            ) : (
                <ColumnIcon
                    size={variant === 'compact' ? 18 : 22}
                    weight={selected ? 'fill' : 'regular'}
                    aria-hidden="true"
                />
            )}
        </button>
    );
};
