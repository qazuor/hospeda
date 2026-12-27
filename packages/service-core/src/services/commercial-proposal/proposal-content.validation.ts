/**
 * @module services/commercial-proposal/proposal-content.validation
 *
 * Content rules of a draft (HOS-3285, spec section 10.6). They are the rules of
 * HOS-2211 D39, so that a saved proposal can always be converted. Every refusal
 * names the field and never carries the text typed.
 *
 * What the draft already stores in the same line (plan version, key, add-on
 * version) is not checked against today's catalog again: a retired plan never
 * blocks editing the price of an existing draft.
 */

import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalContent,
    type CommercialProposalDraftInput,
    type CommercialProposalLine,
    getCatalogKey,
    getEntitlementKeyCapability,
    getLimitKeyCapability,
    isWinAnsiPrintable,
    UNLIMITED_LIMIT_VALUE
} from '@repo/schemas';
import { proposalError } from './commercial-proposal.errors.js';
import type { ProposalCatalog, ProposalCatalogVertical } from './commercial-proposal.ports.js';
import { assertLineComplements } from './proposal-complement.validation.js';

type DraftLine = CommercialProposalDraftInput['lines'][number];

/** Refuses two lines of one vertical, naming the second. */
function assertOneLinePerVertical(lines: readonly DraftLine[]): void {
    const seen = new Set<string>();
    for (const [index, line] of lines.entries()) {
        if (seen.has(line.vertical)) {
            throw proposalError({
                reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DUPLICATE_VERTICAL,
                path: `lines.${index}`
            });
        }
        seen.add(line.vertical);
    }
}

/** Refuses any typed text the PDF cannot print. */
function assertPrintable(input: CommercialProposalDraftInput): void {
    const texts: readonly (readonly [string, string])[] = [
        ['recipientName', input.recipientName],
        ['recipientCompany', input.recipientCompany ?? ''],
        ...input.items.map((item, index) => [`items.${index}`, item] as const)
    ];
    for (const [path, text] of texts) {
        if (isWinAnsiPrintable({ text })) continue;
        throw proposalError({
            reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_TEXT_NOT_PRINTABLE,
            path
        });
    }
}

/** Whether a number is a whole, non-negative amount an `integer` column holds. */
function isCatalogAmount(value: number): boolean {
    return Number.isInteger(value) && value >= 0 && value <= UNLIMITED_LIMIT_VALUE;
}

/**
 * Checks the features and limits of one line: offered by the vertical or
 * already stored, sellable, not repeated, with a valid value and with their
 * capability granted by the line.
 */
function assertLineKeys({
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
    const granted = new Set(line.entitlements.map((entry) => entry.key));
    const refuse = (field: string): never => {
        throw proposalError({
            reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_KEY_NOT_ALLOWED,
            path: `${path}.${field}`
        });
    };
    const isUnavailable = (key: string, capability: string | undefined): boolean =>
        getCatalogKey({ key })?.keyClass !== 'COMMERCIAL' ||
        (capability !== undefined && !granted.has(capability));

    const seenEntitlements = new Set<string>();
    for (const [index, { key, quota }] of line.entitlements.entries()) {
        const kept = stored?.entitlements.find((entry) => entry.key === key);
        const offeredKey = kept !== undefined || offered.allowedEntitlementKeys.includes(key);
        const quotaAllowed =
            quota === null ||
            (isCatalogAmount(quota) &&
                ((kept !== undefined && kept.quota !== null) ||
                    offered.meteredEntitlementKeys.includes(key)));
        if (
            !offeredKey ||
            !quotaAllowed ||
            seenEntitlements.has(key) ||
            isUnavailable(key, getEntitlementKeyCapability({ key }))
        ) {
            refuse(`entitlements.${index}`);
        }
        seenEntitlements.add(key);
    }

    const seenLimits = new Set<string>();
    for (const [index, { key, value }] of line.limits.entries()) {
        const offeredKey =
            stored?.limits.some((entry) => entry.key === key) === true ||
            offered.allowedLimitKeys.includes(key);
        if (
            !offeredKey ||
            !isCatalogAmount(value) ||
            seenLimits.has(key) ||
            isUnavailable(key, getLimitKeyCapability({ key }))
        ) {
            refuse(`limits.${index}`);
        }
        seenLimits.add(key);
    }
}

/**
 * The rules that need no catalog (400): one line per vertical and only
 * printable text. Exposed so a caller can answer them before looking anything up.
 *
 * @param input - The draft as the builder sends it
 * @throws {ServiceError} With the first reason that applies and its `path`
 */
export function assertProposalDraftShape(input: CommercialProposalDraftInput): void {
    assertOneLinePerVertical(input.lines);
    assertPrintable(input);
}

/**
 * Validates a draft before it is saved: the shape of the whole draft first (400),
 * then each line against the catalog (422).
 *
 * @param input.input - The draft as the builder sends it
 * @param input.stored - Content of the stored draft, `null` when there is none
 * @param input.catalog - Today's quotable catalog
 * @throws {ServiceError} With the first reason that applies and its `path`
 */
export function validateProposalDraft({
    input,
    stored,
    catalog
}: {
    readonly input: CommercialProposalDraftInput;
    readonly stored: CommercialProposalContent | null;
    readonly catalog: ProposalCatalog;
}): void {
    assertProposalDraftShape(input);

    for (const [index, line] of input.lines.entries()) {
        const path = `lines.${index}`;
        const offered = catalog[line.vertical];
        const storedLine = stored?.lines.find((entry) => entry.vertical === line.vertical);

        const planAvailable =
            storedLine?.planVersionId === line.planVersionId ||
            offered.plans.some((plan) => plan.planVersionId === line.planVersionId);
        if (!planAvailable) {
            throw proposalError({
                reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_PLAN_NOT_AVAILABLE,
                path: `${path}.planVersionId`
            });
        }

        assertLineKeys({ line, path, stored: storedLine, offered });

        if (line.entitlements.length + line.limits.length + line.complements.length === 0) {
            throw proposalError({
                reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_KEY_NOT_ALLOWED,
                path
            });
        }

        assertLineComplements({ line, path, stored: storedLine, offered });
    }
}
