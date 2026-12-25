/**
 * Step 2 of the add-on purchase when there is nothing to choose (HOS-2988, D-2/D-4): the single
 * eligible destination is picked for the owner, and the stepper says what was picked. Pure
 * decisions, so the screen only wires them.
 *
 * @module lib/billing/addon-auto-target
 */

import { isAlreadyGranted } from './addon-already-granted';
import {
    type ActiveAddonInstance,
    type AddonSubscriptionTarget,
    isAddonActiveOnTarget
} from './addon-purchase';
import type { AddonScopeType } from './addon-scope';

/** The destination the owner did not have to choose. */
export type ResolvedAutoTarget<TListing extends { readonly listingId: string }> =
    | {
          readonly auto: true;
          readonly kind: 'subscription';
          readonly target: AddonSubscriptionTarget;
      }
    | { readonly auto: true; readonly kind: 'listing'; readonly target: TListing }
    | { readonly auto: true; readonly kind: 'account' };

/** The answer of {@link resolveAutoSelectedTarget}: a resolved destination, or `auto: false`. */
export type AutoSelectedTarget<TListing extends { readonly listingId: string }> =
    | ResolvedAutoTarget<TListing>
    | { readonly auto: false };

/**
 * Decide whether step 2 resolves on its own. A subscription-scoped or listing-scoped add-on
 * auto-selects when exactly one destination is eligible and the add-on is not already active on
 * it (an active one stays visible in the picker, as before) and its plan does not already
 * include it (HOS-3221); an account-scoped add-on has no
 * destination to choose and always resolves to the account.
 *
 * @param input.scopeType - The offer scope.
 * @param input.slug - The offer slug (to detect an add-on already active on the destination).
 * @param input.subscriptionTargets - Eligible subscriptions (`VERTICAL_SUBSCRIPTION`).
 * @param input.listingTargets - Eligible listings (`LISTING`).
 * @param input.activeInstances - What the owner already holds.
 * @param input.alreadyGrantedVerticals - Verticals whose plan already includes the add-on.
 * @returns The resolved destination, or `{ auto: false }` when the owner must choose.
 */
export function resolveAutoSelectedTarget<
    TListing extends { readonly listingId: string; readonly vertical: string }
>(input: {
    readonly scopeType: AddonScopeType;
    readonly slug: string;
    readonly subscriptionTargets: readonly AddonSubscriptionTarget[];
    readonly listingTargets: readonly TListing[];
    readonly activeInstances: readonly ActiveAddonInstance[];
    readonly alreadyGrantedVerticals?: readonly string[];
}): AutoSelectedTarget<TListing> {
    if (input.scopeType === 'USER' || input.scopeType === 'GLOBAL')
        return { auto: true, kind: 'account' };
    const selectable = (targetId: string, vertical: string) =>
        !isAlreadyGranted({ offer: input, vertical }) &&
        !isAddonActiveOnTarget({ active: input.activeInstances, slug: input.slug, targetId });
    if (input.scopeType === 'VERTICAL_SUBSCRIPTION') {
        const [only] = input.subscriptionTargets;
        return input.subscriptionTargets.length === 1 && only && selectable(only.id, only.vertical)
            ? { auto: true, kind: 'subscription', target: only }
            : { auto: false };
    }
    const [only] = input.listingTargets;
    return input.listingTargets.length === 1 && only && selectable(only.listingId, only.vertical)
        ? { auto: true, kind: 'listing', target: only }
        : { auto: false };
}

/** Lower-cases one character and drops its diacritics (`í` -> `i`), keeping one output per input. */
function foldChar(char: string): string {
    return char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * HOS-3000: drop a leading vertical label from a plan name, so «Comer y salir · tu suscripción
 * Comer y salir Básico» reads «Comer y salir · tu suscripción Básico». The label only counts
 * when the plan name STARTS with it, ignoring case and accents, and a space follows; a label
 * inside the name or glued to the next word stays. Never returns an empty string: a plan name
 * that is only the label is kept whole.
 *
 * @param input.planName - The plan name, as the subscription read gives it.
 * @param input.verticalLabel - The vertical label in the visitor's language.
 * @returns The plan name without the leading vertical label, or `planName` unchanged.
 */
export function stripVerticalFromPlanName(input: {
    readonly planName: string;
    readonly verticalLabel: string;
}): string {
    const { planName } = input;
    const label = [...input.verticalLabel.trim()].map(foldChar).join('');
    if (label.length === 0) return planName;
    const chars = [...planName];
    let folded = '';
    let consumed = 0;
    while (consumed < chars.length && folded.length < label.length) {
        folded += foldChar(chars[consumed] ?? '');
        consumed += 1;
    }
    if (folded !== label || !/^\s/u.test(chars[consumed] ?? '')) return planName;
    const rest = chars.slice(consumed).join('').trim();
    return rest.length > 0 ? rest : planName;
}

/** What the stepper's step 2 says about an auto-selected destination (copy keys + values). */
export type AutoTargetLabel =
    | { readonly kind: 'account' }
    | { readonly kind: 'subscription'; readonly vertical: string; readonly planName: string }
    | { readonly kind: 'listing'; readonly name: string; readonly vertical: string };

/**
 * The facts the step-2 label shows for the destination that was chosen automatically. The plan
 * name comes from the subscription read (the catalog), never from code.
 *
 * @param input.selected - The resolved destination (must be `auto: true`).
 */
export function describeAutoTarget(input: {
    readonly selected:
        | { readonly kind: 'account' }
        | { readonly kind: 'subscription'; readonly target: AddonSubscriptionTarget }
        | {
              readonly kind: 'listing';
              readonly target: { readonly name: string; readonly vertical: string };
          };
}): AutoTargetLabel {
    const { selected } = input;
    if (selected.kind === 'account') return { kind: 'account' };
    if (selected.kind === 'subscription')
        return {
            kind: 'subscription',
            vertical: selected.target.vertical,
            planName: selected.target.planName
        };
    return { kind: 'listing', name: selected.target.name, vertical: selected.target.vertical };
}
