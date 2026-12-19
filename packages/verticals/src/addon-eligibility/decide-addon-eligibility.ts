/**
 * The pure eligibility decision for an addon (HOS-2292): given the keys the
 * addon version grants and the owner's PLAN-ONLY effective set, it answers
 * whether the owner may buy it. No I/O, no catalog reader, no billing: the
 * caller resolves the plan-only set and the owner's business lines.
 *
 * The rules (owner decision, HOS-2252 round 1, #3): an add-on is offered when
 * the plan already has the base capacity, never by plan name.
 *
 * - Entitlement key `e`: when `e` is a trait of a section that declares its own
 *   `entitlementKey` (derived from `LISTING_SECTIONS`), that section capability
 *   must be > 0 in the plan-only set (`NO_BASE_CAPACITY`). When `e` is a trait
 *   of a section owned by business lines, the owner must have at least one live
 *   listing of the vertical with one of those lines (`RUBRO_MISMATCH`). A key
 *   that is not a trait asks for neither: it is "already granted" when its
 *   plan-only value is > 0, otherwise eligible.
 * - Limit key `l`: the plan-only base value must be > 0 (`NO_BASE_CAPACITY`);
 *   when the catalog declares a capability entitlement for the limit
 *   (`LIMIT_KEY_CAPABILITY`), that capability must be > 0 too. `l` is "already
 *   granted" when the plan-only value is unlimited.
 * - An add-on that grants no keys is eligible.
 * - Check order: `RUBRO_MISMATCH`, then `NO_BASE_CAPACITY`, then `ALREADY_GRANTED`
 *   (when EVERY key is already granted).
 */
import type { AddonEligibilityResponse } from '@repo/billing-verticals-contract';
import {
    getLimitKeyCapability,
    isUnlimitedLimit,
    LISTING_SECTIONS,
    type ListingSectionId,
    type ListingVertical,
    resolveSectionBusinessLines
} from '@repo/schemas';

const LISTING_VERTICALS: ReadonlySet<string> = new Set(['accommodation', 'venue', 'experience']);

function isListingVertical(vertical: string): vertical is ListingVertical {
    return LISTING_VERTICALS.has(vertical);
}

/** A section narrowed to what the trait derivation reads. */
interface SectionDefinition {
    readonly id: string;
    readonly entitlementKey?: string;
    readonly traits?: readonly { readonly entitlementKey?: string }[];
}

/** What an entitlement key asks for: the section capability and the section it is a trait of (when any). */
interface EntitlementRequirement {
    /** The section's own `entitlementKey`, set only when the key is a trait of a section that declares one. */
    readonly sectionCapability?: string;
    /** The section id, set only when the key is a trait of a section. */
    readonly sectionId?: string;
}

/**
 * Derives what an entitlement key asks for. A key that is not a trait of any
 * section asks for no capability and no rubro: it is only "already granted"
 * when the plan grants it. A key that is a trait of a section with its own
 * `entitlementKey` asks for that capability; a trait of a section owned by
 * business lines also asks the rubro.
 */
function entitlementRequirement(vertical: string, key: string): EntitlementRequirement {
    if (!isListingVertical(vertical)) return {};
    const sections = LISTING_SECTIONS[vertical] as unknown as readonly SectionDefinition[];
    for (const section of sections) {
        if (section.traits?.some((trait) => trait.entitlementKey === key)) {
            return {
                ...(section.entitlementKey === undefined
                    ? {}
                    : { sectionCapability: section.entitlementKey }),
                sectionId: section.id
            };
        }
    }
    return {};
}

/** The business lines that own a section, as plain strings (empty when none or not a listing vertical). */
function sectionBusinessLines(vertical: string, sectionId: string): readonly string[] {
    if (!isListingVertical(vertical)) return [];
    return resolveSectionBusinessLines({
        vertical,
        sectionId: sectionId as ListingSectionId<ListingVertical>
    }).map((line) => String(line.value));
}

/** The input of {@link decideAddonEligibility}. */
export interface DecideAddonEligibilityArgs {
    readonly vertical: string;
    readonly entitlementKeys: readonly string[];
    readonly limitKeys: readonly string[];
    /** The owner's plan-only effective set, folded (no ADDON sources). */
    readonly planOnly: ReadonlyMap<string, number>;
    /** The business lines of the owner's live listings of the vertical. */
    readonly ownerBusinessLines: readonly string[];
}

/**
 * Decides whether an owner may buy an addon version in a vertical.
 *
 * @param args - The addon keys, the plan-only set and the owner's business lines.
 * @returns `{ eligible: true }` or `{ eligible: false, reason }`.
 */
export function decideAddonEligibility(args: DecideAddonEligibilityArgs): AddonEligibilityResponse {
    const { vertical, entitlementKeys, limitKeys, planOnly, ownerBusinessLines } = args;
    if (entitlementKeys.length === 0 && limitKeys.length === 0) return { eligible: true };

    let rubroMismatch = false;
    let capacityMissing = false;
    let alreadyGranted = 0;

    for (const key of entitlementKeys) {
        const requirement = entitlementRequirement(vertical, key);
        if (
            requirement.sectionCapability !== undefined &&
            (planOnly.get(requirement.sectionCapability) ?? 0) <= 0
        )
            capacityMissing = true;
        if (requirement.sectionId !== undefined) {
            const requiredLines = sectionBusinessLines(vertical, requirement.sectionId);
            if (
                requiredLines.length > 0 &&
                !requiredLines.some((line) => ownerBusinessLines.includes(line))
            )
                rubroMismatch = true;
        }
        if ((planOnly.get(key) ?? 0) > 0) alreadyGranted += 1;
    }

    for (const key of limitKeys) {
        const value = planOnly.get(key) ?? 0;
        if (value <= 0) capacityMissing = true;
        const capability = getLimitKeyCapability({ key });
        if (capability !== undefined && (planOnly.get(capability) ?? 0) <= 0)
            capacityMissing = true;
        if (isUnlimitedLimit({ value })) alreadyGranted += 1;
    }

    if (rubroMismatch) return { eligible: false, reason: 'RUBRO_MISMATCH' };
    if (capacityMissing) return { eligible: false, reason: 'NO_BASE_CAPACITY' };
    if (alreadyGranted === entitlementKeys.length + limitKeys.length)
        return { eligible: false, reason: 'ALREADY_GRANTED' };
    return { eligible: true };
}
