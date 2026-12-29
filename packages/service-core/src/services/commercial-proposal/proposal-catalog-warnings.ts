/**
 * @module services/commercial-proposal/proposal-catalog-warnings
 *
 * What changed in the catalog since the open draft was saved (HOS-3290, AC-4.8).
 * Pure: a warning only informs, nothing is updated.
 */

import type { CommercialProposalContent, CommercialProposalWarning } from '@repo/schemas';
import type { ProposalCatalog, ProposalLabelResolverPort } from './commercial-proposal.ports.js';
import type { StoredProposalDraft } from './proposal-draft-content.js';

type DraftLine = CommercialProposalContent['lines'][number];

/** What a stored line names that the catalog no longer offers. */
export interface RetiredCatalogEntry {
    readonly code: 'PLAN_RETIRED' | 'COMPLEMENT_RETIRED';
    /** `lines.0` or `lines.0.complements.1`. */
    readonly path: string;
}

/**
 * The plan and the complements of a line that today's catalog does not offer:
 * retired, or no longer eligible for the line's vertical.
 *
 * @param input.line - The stored line
 * @param input.path - Where the line is, for example `lines.0`
 * @param input.catalog - Today's quotable catalog
 * @returns One entry per missing plan or complement, the plan first
 */
export function findRetiredCatalogEntries({
    line,
    path,
    catalog
}: {
    readonly line: DraftLine;
    readonly path: string;
    readonly catalog: ProposalCatalog;
}): RetiredCatalogEntry[] {
    const offered = catalog[line.vertical];
    const retired: RetiredCatalogEntry[] = [];
    if (!offered.plans.some((entry) => entry.planId === line.planId)) {
        retired.push({ code: 'PLAN_RETIRED', path });
    }
    for (const [index, { addonVersionId }] of line.complements.entries()) {
        if (offered.complements.some((entry) => entry.addonVersionId === addonVersionId)) continue;
        retired.push({ code: 'COMPLEMENT_RETIRED', path: `${path}.complements.${index}` });
    }
    return retired;
}

/** The warnings of one line. */
function lineWarnings({
    line,
    path,
    locale,
    catalog,
    labels
}: {
    readonly line: DraftLine;
    readonly path: string;
    readonly locale: StoredProposalDraft['locale'];
    readonly catalog: ProposalCatalog;
    readonly labels: ProposalLabelResolverPort;
}): CommercialProposalWarning[] {
    const warnings: CommercialProposalWarning[] = [];
    const plan = catalog[line.vertical].plans.find((entry) => entry.planId === line.planId);
    if (plan) {
        if (plan.planVersionId !== line.planVersionId) {
            warnings.push({ code: 'PLAN_REPUBLISHED', path });
        }
        const name = labels.planName({ slug: plan.slug, fallback: plan.name, locale });
        if (name !== line.planName) warnings.push({ code: 'PLAN_RENAMED', path });
    }
    return [...warnings, ...findRetiredCatalogEntries({ line, path, catalog })];
}

/**
 * The warnings of the open draft.
 *
 * @param input.draft - The stored draft
 * @param input.catalog - Today's quotable catalog
 * @param input.labels - Resolves names in the draft's language
 * @param input.currentConditions - Today's conditions in the draft's language
 * @returns One warning per change, each naming its line
 */
export function buildProposalCatalogWarnings({
    draft,
    catalog,
    labels,
    currentConditions
}: {
    readonly draft: StoredProposalDraft;
    readonly catalog: ProposalCatalog;
    readonly labels: ProposalLabelResolverPort;
    readonly currentConditions: string;
}): CommercialProposalWarning[] {
    const warnings = draft.content.lines.flatMap((line, index) =>
        lineWarnings({
            line,
            path: `lines.${index}`,
            locale: draft.locale,
            catalog,
            labels
        })
    );
    if (draft.conditionsText !== currentConditions) {
        warnings.push({ code: 'CONDITIONS_CHANGED', path: 'conditions' });
    }
    return warnings;
}
