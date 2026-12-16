/**
 * @file DetailCompareButton.client.tsx
 * @description React island rendering an always-visible, labeled button on the
 * accommodation detail page (HOS-85 T-010) that directly toggles this single
 * accommodation in/out of the client-only comparison selection.
 *
 * Unlike {@link import('@/components/shared/compare/CompareButton.client').CompareButton}
 * — a circular icon-only button used on listing cards inside a mode-gated
 * selecting UI — the detail page shows exactly one accommodation, so there is
 * no "compare mode" here: the button toggles this accommodation directly and
 * is always visible. It reuses the same {@link useCompareGuard} entitlement +
 * limit guard so plan gating (upsell / limit toasts) behaves identically to
 * the listing button.
 *
 * HOS-2761: the button explains itself. A chip inside it carries the viewer's
 * comparison state, and a visually hidden sentence inside the button (plus the
 * `title` tooltip) spells it out, so screen readers get it from the accessible
 * name rather than the poorly supported `aria-description`:
 * - signed in with comparison: «n/max» (from `useCompareGuard`), plus a crown
 *   when the catalog sells a plan that compares more than the viewer's own cap;
 * - signed in without comparison: a crown and the catalog plan that adds it;
 * - guest: «Gratis» when a free account already compares, and a tap opens the
 *   sign-up prompt, never a plan upsell.
 * Guest means a SETTLED session with no user (`isResolved`): a failed
 * `/auth/me` is not a guest. Until the session settles, a gated tap is ignored.
 * No number is hard-coded: the viewer's cap comes from the entitlement hook and
 * the free and upgrade caps from the public catalog (`readComparePlan`); an
 * unlimited catalog cap is said in words, never as the sentinel number.
 *
 * Responsive note (HOS-85 post-review fix): the visible label collapses to
 * an icon-only circle below 768px (see DetailCompareButton.module.css) so it
 * does not overflow the header next to the FavoriteButton on mobile. The
 * `.label` span is visually hidden (NOT `display: none`) in that range, so the
 * accessible name keeps coming from the visible label plus an sr-only
 * accommodation name. No `aria-label` is used: it would replace the visible
 * label and break WCAG 2.5.3 (label in name).
 *
 * @module components/accommodation/DetailCompareButton
 */

import { CheckIcon, ColumnIcon, CrownIcon } from '@repo/icons';
import { isUnlimitedLimit } from '@repo/schemas';
import { type FC, type ReactNode, useRef, useState } from 'react';
import { AuthRequiredPopover } from '@/components/auth/AuthRequiredPopover.client';
import { CompareUpsellPopover } from '@/components/shared/compare/CompareUpsellPopover.client';
import { comparisonBenefit } from '@/components/shared/compare/comparison-benefit';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { useCompareGuard } from '@/hooks/useCompareGuard';
import { buildCompareLimitMessage, compareUpgradeHint } from '@/lib/billing/compare-limit-message';
import {
    type CompareCapacity,
    type CompareUpgrade,
    pickCompareUpgrade
} from '@/lib/billing/compare-upgrade';
import { cn } from '@/lib/cn';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import {
    type CompareVertical,
    compareKey,
    comparePagePath,
    DEFAULT_COMPARE_VERTICAL
} from '@/store/compare-verticals';
import { addToast } from '@/store/toast-store';
import styles from './DetailCompareButton.module.css';

/** Props for the DetailCompareButton island. */
export interface DetailCompareButtonProps {
    /** UUID of the accommodation to toggle in the comparison list. */
    readonly accommodationId: string;
    /** Accommodation name, used for the sr-only name suffix and the compare-bar label. */
    readonly accommodationName: string;
    /** Thumbnail URL stored alongside the selection for the compare-bar preview. */
    readonly accommodationThumbnailUrl?: string;
    /**
     * Vertical the listing belongs to (HOS-3128). Defaults to accommodation. The
     * `accommodation*` prop names predate the venue and experience comparators
     * and carry the id/name/thumbnail of whichever listing the page shows.
     */
    readonly vertical?: CompareVertical;
    /** Locale for label and toast messaging. Defaults to `es`. */
    readonly locale?: SupportedLocale;
    /**
     * HOS-2554: catalog names of the plans that carry this feature, read server-side and
     * handed down (the catalog reader is server-only). Empty when it could not be read.
     */
    readonly planName?: string | null;
    /** Catalog limit for the advertised plan. */
    readonly planCapacity?: number;
    /** HOS-2761: how many listings a free account compares (catalog floor), when it can. */
    readonly freeCapacity?: CompareCapacity;
    /** HOS-2761: catalog plans that compare more than the floor, in catalog order. */
    readonly upgrades?: readonly CompareUpgrade[];
    /** Additional CSS classes forwarded to the root button element. */
    readonly className?: string;
    /** Keep the badge and usage inside the dock's fixed-size button. */
    readonly compact?: boolean;
    /**
     * Label pair that replaces «Agregar a comparación» / «En comparación», for a
     * surface with its own vocabulary (the listing action bar, HOS-2579 §6.10.2).
     * It is still the button's visible-or-sr-only text, never an `aria-label`.
     */
    readonly labels?: { readonly add: string; readonly remove: string };
}

/**
 * Labeled compare-toggle button for the accommodation detail page.
 *
 * Renders a secondary button whose label and icon reflect whether this
 * accommodation is currently in the comparison selection ("Agregar a
 * comparación" / "En comparación"). Clicking delegates to
 * {@link useCompareGuard.toggle}, then surfaces a toast based on the outcome
 * (added / removed / upsell / limit) — identical UX to the listing card's
 * {@link import('@/components/shared/compare/CompareButton.client').CompareButton}.
 *
 * @param props - {@link DetailCompareButtonProps}
 * @returns The labeled compare toggle button island.
 *
 * @example
 * ```astro
 * <DetailCompareButton
 *   accommodationId={accommodation.id}
 *   accommodationName={accommodation.name}
 *   accommodationThumbnailUrl={accommodation.thumbnailUrl}
 *   locale={locale}
 *   client:load
 * />
 * ```
 */
export const DetailCompareButton: FC<DetailCompareButtonProps> = ({
    accommodationId,
    accommodationName,
    accommodationThumbnailUrl,
    vertical = DEFAULT_COMPARE_VERTICAL,
    locale = 'es',
    planName = null,
    planCapacity,
    freeCapacity,
    upgrades,
    className,
    compact = false,
    labels
}) => {
    const k = (key: string): string => compareKey({ vertical, key });
    const { t, tPlural } = createTranslations(locale);
    const { isInList, isLoading, maxItems, count, canCompare, toggle } = useCompareGuard(vertical);
    // Same session source as the favorite heart next to it. `user === null` is a
    // guest only once the session is settled: a failed `/auth/me` also leaves it
    // null, and a signed-in VIP must never be invited to create an account.
    const { user, isResolved } = useAccountPermissions();
    const isGuest = isResolved && user === null;
    const buttonRef = useRef<HTMLButtonElement>(null);
    const [upsellOpen, setUpsellOpen] = useState(false);
    const [authOpen, setAuthOpen] = useState(false);
    const hasUsage =
        !isLoading &&
        canCompare &&
        Number.isFinite(maxItems) &&
        maxItems > 0 &&
        !isUnlimitedLimit({ value: maxItems });
    const usage = hasUsage
        ? t('common.card.compareUsage', undefined, { count, max: maxItems })
        : undefined;
    // The first catalog plan that beats the viewer's OWN cap (not the floor's).
    const upgradePlan = hasUsage ? pickCompareUpgrade({ upgrades, current: maxItems }) : undefined;
    const upgrade = upgradePlan
        ? compareUpgradeHint({ t, tPlural, upgrade: upgradePlan, vertical })
        : undefined;

    const selected = isInList(accommodationId);
    const gated = !selected && !canCompare;
    const guestGate = gated && isGuest;
    const planGate = gated && isResolved && user !== null && !isLoading;
    const guestMessage =
        freeCapacity === 'unlimited'
            ? t(k('gate.signUpBenefitUnlimited'))
            : freeCapacity
              ? tPlural(k('gate.signUpBenefit'), freeCapacity)
              : t(k('gate.authMessage'));

    /** What the button says about the viewer's comparison: the `title` and an sr-only sentence. */
    const description = usage
        ? [usage, upgrade].filter(Boolean).join(' ')
        : guestGate
          ? guestMessage
          : planGate && planName
            ? comparisonBenefit({ t, tPlural, planName, planCapacity, vertical })
            : undefined;

    /** The visible chip of the labeled (header) form. */
    let chip: ReactNode = null;
    if (usage) {
        chip = (
            <>
                {count}/{maxItems}
                {upgrade && (
                    <CrownIcon
                        size={12}
                        weight="fill"
                        aria-hidden="true"
                    />
                )}
            </>
        );
    } else if (guestGate && freeCapacity) {
        chip = t(k('detail.free'), 'Gratis');
    } else if (planGate && planName) {
        chip = (
            <>
                <CrownIcon
                    size={12}
                    weight="fill"
                    aria-hidden="true"
                />
                {planName}
            </>
        );
    }

    const comparePageHref = `/${locale}/${comparePagePath(vertical)}/`;
    // Compare is a tourist feature → tourist plans page, not owner plans (BETA-200).
    // The path comes from the shared map (HOS-1032) rather than being spelled in
    // this template literal: it had gone stale twice already through two moves
    // of the same page, and a hand-written copy is what makes that possible.
    const pricingHref = `/${locale}/${PRICING_PAGE_PATH_BY_AUDIENCE.tourist}/`;
    const returnUrl =
        typeof window === 'undefined'
            ? ''
            : `${window.location.pathname}${window.location.search}${window.location.hash}`;

    const label = selected
        ? (labels?.remove ?? t(k('detail.added'), 'En comparación'))
        : (labels?.add ?? t(k('detail.add'), 'Agregar a comparación'));

    const handleClick = (): void => {
        // Defer while entitlements are still loading (guard fails closed until known).
        if (!selected && isLoading) return;
        // Gated before the session settles: nothing to show yet, so the tap is
        // ignored rather than queued (it used to pop the upsell later, unasked).
        if (gated && !guestGate && !planGate) return;
        if (guestGate) {
            // A guest is invited to sign up, never sold a plan (HOS-2761).
            setAuthOpen((open) => !open);
            return;
        }
        if (gated) {
            setUpsellOpen((open) => !open);
            return;
        }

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
        if (result.reason === 'upsell') return;

        // result.reason === 'limit'
        // HOS-2961: names the bigger catalog plan, with a «Ver planes» action.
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

    return (
        <span className={styles.root}>
            <button
                ref={buttonRef}
                type="button"
                aria-pressed={selected}
                aria-busy={!selected && isLoading}
                aria-haspopup={guestGate || planGate ? 'dialog' : undefined}
                aria-expanded={guestGate ? authOpen : planGate ? upsellOpen : undefined}
                title={description}
                data-selected={selected ? 'true' : undefined}
                className={cn(styles.button, compact && styles.compact, className)}
                onClick={handleClick}
            >
                {selected ? (
                    <CheckIcon
                        size={18}
                        weight="bold"
                        aria-hidden="true"
                    />
                ) : (
                    <ColumnIcon
                        size={18}
                        weight="regular"
                        aria-hidden="true"
                    />
                )}
                <span className={styles.label}>{label}</span>
                <span className="sr-only">, {accommodationName}</span>
                {description && (
                    <span
                        className="sr-only"
                        data-compare-description
                    >
                        . {description}
                    </span>
                )}
                {!compact && chip && (
                    <span
                        className={styles.chip}
                        aria-hidden="true"
                        data-compare-chip
                    >
                        {chip}
                    </span>
                )}
                {compact && planGate && planName && (
                    <span className={styles.compactBadge}>
                        <CrownIcon
                            size={12}
                            weight="fill"
                            aria-hidden="true"
                        />
                    </span>
                )}
                {compact && usage && (
                    <span
                        className={styles.compactUsage}
                        aria-hidden="true"
                    >
                        {count}/{maxItems}
                    </span>
                )}
            </button>
            {upsellOpen && planGate && (
                <CompareUpsellPopover
                    anchorRef={buttonRef}
                    message={comparisonBenefit({ t, tPlural, planName, planCapacity, vertical })}
                    ctaLabel={t(k('gate.upsellCta'), 'Ver planes')}
                    ctaHref={pricingHref}
                    onClose={() => setUpsellOpen(false)}
                    dialogLabel={t(k('upsell.title'))}
                    closeLabel={t('common.auth.close')}
                    dismissLabel={t('common.vipGate.notNow')}
                />
            )}
            {authOpen && guestGate && (
                <AuthRequiredPopover
                    anchorRef={buttonRef}
                    message={guestMessage}
                    onClose={() => setAuthOpen(false)}
                    locale={locale}
                    returnUrl={returnUrl}
                    icon={
                        <ColumnIcon
                            size={16}
                            weight="regular"
                            aria-hidden="true"
                        />
                    }
                    dialogLabel={t('common.auth.authRequired')}
                    closeLabel={t('common.auth.close')}
                    signInLabel={t('common.auth.signIn')}
                    registerLabel={t('common.auth.createAccount')}
                />
            )}
        </span>
    );
};
