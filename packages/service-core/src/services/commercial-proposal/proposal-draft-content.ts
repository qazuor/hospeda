/**
 * @module services/commercial-proposal/proposal-draft-content
 *
 * Builds the row of a draft version from what the builder sends (HOS-3286, spec
 * section 10.5). Every id and name comes from the catalog and the label
 * resolver, never from the client.
 *
 * Saving in the same language keeps the stored name of everything the line
 * already had on the same plan version. Another plan version refreshes the
 * whole line, and another language resolves everything again.
 */

import type { CommercialProposalDraftValues } from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalContent,
    CommercialProposalContentSchema,
    type CommercialProposalDefaults,
    type CommercialProposalDraftInput,
    type CommercialProposalLine,
    type CommercialProposalLocale,
    getCatalogKey,
    resolveProposalConditions
} from '@repo/schemas';
import { proposalError } from './commercial-proposal.errors.js';
import type {
    ProposalCatalog,
    ProposalLabelResolverPort,
    ProposalPlanVersion
} from './commercial-proposal.ports.js';

type DraftLine = CommercialProposalDraftInput['lines'][number];

/** The stored draft a save replaces. */
export interface StoredProposalDraft {
    readonly locale: CommercialProposalLocale;
    readonly content: CommercialProposalContent;
    readonly conditionsText: string;
}

/** The commercial entries of a list as a sorted, comparable set. */
function comparableSet(entries: readonly (readonly [string, number | null])[]): string {
    return JSON.stringify(
        entries
            .filter(([key]) => getCatalogKey({ key })?.keyClass === 'COMMERCIAL')
            .map(([key, value]) => `${key}=${value}`)
            .sort()
    );
}

/**
 * Whether the features or limits of a line differ from its plan version.
 * Complements never count.
 */
function isAdjusted(line: DraftLine, plan: ProposalPlanVersion): boolean {
    return (
        comparableSet(line.entitlements.map(({ key, quota }) => [key, quota])) !==
            comparableSet(plan.entitlements.map(({ key, quota }) => [key, quota])) ||
        comparableSet(line.limits.map(({ key, value }) => [key, value])) !==
            comparableSet(plan.limits.map(({ key, value }) => [key, value]))
    );
}

/** Builds the snapshot of one line. */
function buildLine({
    line,
    path,
    storedLine,
    keepNames,
    plan,
    catalog,
    labels,
    locale
}: {
    readonly line: DraftLine;
    readonly path: string;
    readonly storedLine: CommercialProposalLine | undefined;
    readonly keepNames: boolean;
    readonly plan: ProposalPlanVersion;
    readonly catalog: ProposalCatalog;
    readonly labels: ProposalLabelResolverPort;
    readonly locale: CommercialProposalLocale;
}): CommercialProposalLine {
    const { vertical } = line;
    const kept = keepNames && storedLine?.planVersionId === line.planVersionId ? storedLine : null;

    return {
        vertical,
        planId: plan.planId,
        planVersionId: line.planVersionId,
        planName:
            kept?.planName ?? labels.planName({ slug: plan.slug, fallback: plan.name, locale }),
        adjusted: isAdjusted(line, plan),
        entitlements: line.entitlements.map(({ key, quota }) => ({
            key,
            label:
                kept?.entitlements.find((entry) => entry.key === key)?.label ??
                labels.entitlementLabel({ vertical, key, locale }),
            quota
        })),
        limits: line.limits.map(({ key, value }) => ({
            key,
            label:
                kept?.limits.find((entry) => entry.key === key)?.label ??
                labels.limitLabel({ key, locale }),
            value
        })),
        complements: line.complements.map(({ addonVersionId, quantity }, index) => {
            const stored = storedLine?.complements.find(
                (entry) => entry.addonVersionId === addonVersionId
            );
            const offered = catalog[vertical].complements.find(
                (entry) => entry.addonVersionId === addonVersionId
            );
            // An add-on no longer offered lives on in the stored snapshot.
            const source = offered ?? stored;
            if (!source) {
                throw proposalError({
                    reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_COMPLEMENT_NOT_ALLOWED,
                    path: `${path}.complements.${index}`
                });
            }
            const keptName = kept && stored ? stored.name : undefined;
            return {
                addonId: source.addonId,
                addonVersionId,
                slug: source.slug,
                name:
                    keptName ??
                    labels.addonName({ slug: source.slug, fallback: source.name, locale }),
                quantity
            };
        })
    };
}

/**
 * The values of the draft version a save writes.
 *
 * The draft must already have passed `validateProposalDraft`.
 *
 * @param input.input - The draft as the builder sends it
 * @param input.stored - The stored draft, `null` when there is none
 * @param input.catalog - Today's quotable catalog
 * @param input.planVersions - The plan version of every line, read by id
 * @param input.labels - Resolves the names in the draft's language
 * @param input.defaults - The current proposal settings
 * @returns The columns of the version row
 * @throws {ServiceError} When a line's plan version or add-on is unknown
 */
export function buildProposalDraftValues({
    input,
    stored,
    catalog,
    planVersions,
    labels,
    defaults
}: {
    readonly input: CommercialProposalDraftInput;
    readonly stored: StoredProposalDraft | null;
    readonly catalog: ProposalCatalog;
    readonly planVersions: readonly ProposalPlanVersion[];
    readonly labels: ProposalLabelResolverPort;
    readonly defaults: CommercialProposalDefaults;
}): CommercialProposalDraftValues {
    const { locale } = input;
    const sameLocale = stored?.locale === locale;

    const lines = input.lines.map((line, index) => {
        const path = `lines.${index}`;
        const plan = planVersions.find((entry) => entry.planVersionId === line.planVersionId);
        if (!plan) {
            throw proposalError({
                reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_PLAN_NOT_AVAILABLE,
                path: `${path}.planVersionId`
            });
        }
        return buildLine({
            line,
            path,
            storedLine: stored?.content.lines.find((entry) => entry.vertical === line.vertical),
            keepNames: sameLocale,
            plan,
            catalog,
            labels,
            locale
        });
    });

    return {
        locale,
        recipientName: input.recipientName,
        recipientEmail: input.recipientEmail,
        recipientCompany: input.recipientCompany || null,
        content: CommercialProposalContentSchema.parse({
            schemaVersion: 1,
            lines,
            items: input.items
        }),
        amountMinor: input.amountMinor,
        cycle: input.cycle,
        paymentMethod: input.paymentMethod,
        validityDays: input.validityDays,
        // A new draft and a new language always take the current text: a proposal
        // in English never carries Spanish conditions.
        conditionsText:
            stored && sameLocale && input.conditions === 'keep'
                ? stored.conditionsText
                : resolveProposalConditions({ conditions: defaults.conditions, locale })
    };
}
