/**
 * @file compare-limit-message.ts
 * @description One builder for the «you hit your comparison limit» message
 * (HOS-2961), shared by every surface that can hit it: the card button, the
 * card select overlay, the matrix error panel and the listing header button.
 * The message names the bigger catalog plan (and how much it compares) and
 * carries a «Ver planes» action, so the viewer learns what lifts the limit.
 * Nothing is hard-coded: the plan name and capacity come from the catalog
 * (`ComparePlanFacts.upgrades`), and the unlimited sentinel is said in words.
 *
 * Client-safe: it imports only `compare-upgrade`, never the catalog reader.
 */

import type { PluralTranslationFn, TranslationFn } from '@/lib/i18n';
import {
    type CompareVertical,
    compareKey,
    DEFAULT_COMPARE_VERTICAL
} from '@/store/compare-verticals';
import { type CompareCapacity, type CompareUpgrade, pickCompareUpgrade } from './compare-upgrade';

/** The «Con {plan} comparás hasta {n}» sentence for one catalog upgrade. */
export function compareUpgradeHint({
    t,
    tPlural,
    upgrade,
    vertical = DEFAULT_COMPARE_VERTICAL
}: {
    readonly t: TranslationFn;
    readonly tPlural: PluralTranslationFn;
    readonly upgrade: CompareUpgrade;
    /** Vertical whose copy is used (HOS-3128); defaults to accommodation. */
    readonly vertical?: CompareVertical;
}): string {
    const k = (key: string): string => compareKey({ vertical, key });
    return upgrade.capacity === 'unlimited'
        ? t(k('gate.upgradeHintUnlimited'), undefined, {
              plan: upgrade.name
          })
        : tPlural(k('gate.upgradeHint'), upgrade.capacity, {
              plan: upgrade.name
          });
}

/** What a surface shows when the viewer is at their comparison cap. */
export interface CompareLimitMessage {
    /** The plain limit sentence, plus the upgrade sentence when a bigger plan exists. */
    readonly message: string;
    /** The bigger plan being advertised, when the catalog has one. */
    readonly upgrade?: CompareUpgrade;
    /** «Ver planes» link, present only together with `upgrade`. */
    readonly action?: { readonly label: string; readonly href: string };
}

/**
 * Build the limit message for a viewer capped at `maxItems`.
 *
 * @param input.t - Translator.
 * @param input.tPlural - Plural translator.
 * @param input.maxItems - The viewer's own cap (entitlement limit). Below 1 it is unknown
 *   (entitlements loading or failed): the generic limit message, no upgrade.
 * @param input.upgrades - Catalog plans that compare more (`ComparePlanFacts.upgrades`).
 * @param input.pricingHref - Locale-aware tourist plans page.
 * @param input.vertical - Vertical whose copy is used; defaults to accommodation.
 * @returns The message; without `upgrade`/`action` when no plan compares more
 *   (already on the top plan, or the catalog could not be read).
 */
export function buildCompareLimitMessage({
    t,
    tPlural,
    maxItems,
    upgrades,
    pricingHref,
    vertical = DEFAULT_COMPARE_VERTICAL
}: {
    readonly t: TranslationFn;
    readonly tPlural: PluralTranslationFn;
    readonly maxItems: number;
    readonly upgrades: readonly CompareUpgrade[] | undefined;
    readonly pricingHref: string;
    /** Vertical whose copy is used (HOS-3128); defaults to accommodation. */
    readonly vertical?: CompareVertical;
}): CompareLimitMessage {
    const k = (key: string): string => compareKey({ vertical, key });
    // `useMyEntitlements.limit()` answers 0 while loading or after a failed read: an
    // unknown cap. Never say «hasta 0» nor advertise a plan against it.
    if (!Number.isFinite(maxItems) || maxItems < 1) {
        return {
            message: `${t(k('limit.title'), 'Llegaste al máximo')}. ${t(
                k('limit.hint'),
                'Quitá uno para agregar otro.'
            )}`
        };
    }
    const base = tPlural(k('limit.message'), maxItems, { max: maxItems });
    const current: CompareCapacity = maxItems;
    const upgrade = pickCompareUpgrade({ upgrades, current });
    if (!upgrade) return { message: base };
    return {
        message: `${base} ${compareUpgradeHint({ t, tPlural, upgrade, vertical })}`,
        upgrade,
        action: {
            label: t(k('gate.upsellCta'), 'Ver planes'),
            href: pricingHref
        }
    };
}
