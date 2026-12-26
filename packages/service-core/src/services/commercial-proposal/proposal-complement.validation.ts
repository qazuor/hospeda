/**
 * @module services/commercial-proposal/proposal-complement.validation
 *
 * Rules of the add-ons quoted in one line of a draft (HOS-3285, spec section
 * 10.6). Scope, vertical and the featured event are already applied by the
 * catalog, which only offers eligible add-ons.
 */

import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalDraftInput,
    type CommercialProposalLine,
    getEntitlementKeyCapability,
    getLimitKeyCapability,
    isUnlimitedLimit,
    UNLIMITED_LIMIT_VALUE
} from '@repo/schemas';
import { proposalError } from './commercial-proposal.errors.js';
import type {
    ProposalCatalogComplement,
    ProposalCatalogVertical
} from './commercial-proposal.ports.js';

type DraftLine = CommercialProposalDraftInput['lines'][number];

/** The capabilities an add-on needs for what it grants. */
function requiredCapabilities(complement: ProposalCatalogComplement): readonly string[] {
    return [
        ...complement.entitlements.map(({ key }) => getEntitlementKeyCapability({ key })),
        ...complement.limits.map(({ key }) => getLimitKeyCapability({ key }))
    ].filter((capability) => capability !== undefined);
}

/**
 * Checks the add-ons of one line: offered or already stored, not repeated, with
 * their capability, with a quantity they admit, and never adding up to the
 * "unlimited" value by accident.
 *
 * An add-on already stored in the line that today's catalog no longer offers is
 * kept with its stored quantity or a smaller one. A larger one is refused like
 * any add-on that is not offered.
 *
 * @param input.line - The line as sent
 * @param input.path - Path of the line, e.g. `lines.0`
 * @param input.stored - The stored line of the same vertical, if any
 * @param input.offered - What the vertical offers today
 * @throws {ServiceError} `PROPOSAL_COMPLEMENT_NOT_ALLOWED` with the add-on's path
 */
export function assertLineComplements({
    line,
    path,
    stored,
    offered
}: {
    readonly line: DraftLine;
    readonly path: string;
    readonly stored: CommercialProposalLine | undefined;
    readonly offered: ProposalCatalogVertical;
}): void {
    const definitions = line.complements.map((chosen) =>
        offered.complements.find((entry) => entry.addonVersionId === chosen.addonVersionId)
    );
    const isStored = (addonVersionId: string): boolean =>
        stored?.complements.some((entry) => entry.addonVersionId === addonVersionId) === true;
    /** A stored add-on whose grants are unknown today, so it may hold a capability. */
    const hasRetired = line.complements.some(
        (chosen, index) => definitions[index] === undefined && isStored(chosen.addonVersionId)
    );
    const unlimitedKeys = new Set(
        [...line.limits, ...definitions.flatMap((definition) => definition?.limits ?? [])].flatMap(
            ({ key, value }) => (isUnlimitedLimit({ value }) ? [key] : [])
        )
    );
    const totals = new Map(line.limits.map(({ key, value }) => [key, value]));
    const seen = new Set<string>();

    for (const [index, chosen] of line.complements.entries()) {
        const refuse = (): never => {
            throw proposalError({
                reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_COMPLEMENT_NOT_ALLOWED,
                path: `${path}.complements.${index}`
            });
        };
        if (seen.has(chosen.addonVersionId)) refuse();
        seen.add(chosen.addonVersionId);

        const definition = definitions[index];
        if (definition === undefined) {
            // Only what this same line already had, never more of it.
            const kept = stored?.complements.find(
                (entry) => entry.addonVersionId === chosen.addonVersionId
            );
            if (kept === undefined || chosen.quantity > kept.quantity) refuse();
            continue;
        }

        const available = new Set([
            ...line.entitlements.map(({ key }) => key),
            ...definitions.flatMap((other, otherIndex) =>
                otherIndex === index ? [] : (other?.entitlements ?? []).map(({ key }) => key)
            )
        ]);
        const lacksCapability = requiredCapabilities(definition).some(
            (capability) => !available.has(capability)
        );
        if (lacksCapability && !(hasRetired && isStored(chosen.addonVersionId))) refuse();

        if (!definition.allowsQuantity && chosen.quantity !== 1) refuse();

        for (const { key, value } of definition.limits) {
            const total = (totals.get(key) ?? 0) + chosen.quantity * value;
            totals.set(key, total);
            if (total >= UNLIMITED_LIMIT_VALUE && !unlimitedKeys.has(key)) refuse();
        }
    }
}
