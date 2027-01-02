/**
 * @module services/commercial-proposal/proposal-conversion
 *
 * The read-only agreement wizard data (HOS-3328) and the transactional conversion
 * port (HOS-3329). Reading never creates an account or counts as activity.
 *
 * Complements stay apart from the line's entitlements and limits. Folding them
 * is the agreement's arithmetic (HOS-2211), not this module's.
 */

import type {
    DrizzleClient,
    SelectCommercialProposal,
    SelectCommercialProposalVersion
} from '@repo/db';
import { CommercialProposalModel, CommercialProposalVersionModel } from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_REASONS,
    type CommercialProposalConversion,
    type CommercialProposalConversionProblem,
    CommercialProposalConversionSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';
import { type Actor, ServiceError } from '../../types/index.js';
import type { AgreementOfferPorts } from '../billing/agreement/agreement-offer.service.js';
import {
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '../billing/promo/provider-amount-floor.js';
import { assertNotErased, proposalError } from './commercial-proposal.errors.js';
import { assertCanConvertProposals } from './commercial-proposal.permissions.js';
import type { ProposalCatalog } from './commercial-proposal.ports.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';
import { findRetiredCatalogEntries } from './proposal-catalog-warnings.js';
import { resolveProposalStatus } from './proposal-status.js';

const MS_PER_DAY = 86_400_000;

/**
 * Locks and validates a proposal inside the offer transaction. Existing customers must be
 * locked first, consistently with account closure; proposal transitions never lock agreements.
 * The returned writer must run before that transaction commits. No provider call occurs here.
 */
export const beginProposalConversion: NonNullable<
    AgreementOfferPorts['beginProposalConversion']
> = async ({ proposalId, actor, tx, now }) => {
    assertCanConvertProposals(actor);
    const model = new CommercialProposalModel();
    const proposal = await model.lockById({ id: proposalId, tx });
    if (!proposal) throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    const versions = await new CommercialProposalVersionModel().listByProposal({ proposalId, tx });
    assertConvertible({ proposal, versions, now });
    return (offered) => markProposalConverted({ ...offered, proposalId, actor, tx, now });
};

/**
 * Records the conversion and account link inside the caller's offer transaction.
 * The caller must lock the customer and prepare the proposal before creating offer rows.
 * Rechecks eligibility under the proposal lock and throws to roll back the whole offer on conflict.
 */
export async function markProposalConverted(input: {
    readonly proposalId: string;
    readonly agreementId: string;
    readonly customerUserId: string;
    readonly actor: Actor;
    readonly tx: DrizzleClient;
    readonly now: Date;
}): Promise<void> {
    const { proposalId, agreementId, customerUserId, actor, tx, now } = input;
    assertCanConvertProposals(actor);
    const model = new CommercialProposalModel();
    const proposal = await model.lockById({ id: proposalId, tx });
    if (!proposal) throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    const versions = await new CommercialProposalVersionModel().listByProposal({ proposalId, tx });
    assertConvertible({ proposal, versions, now });
    const changed = await model.markConverted({
        id: proposalId,
        agreementId,
        at: now,
        by: actor.id,
        tx
    });
    if (!changed)
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ALREADY_CONVERTED });
    await model.setLinkedUser({ id: proposalId, linkedUserId: customerUserId, tx });
}

/** Argentine calendar days from `from` to `to`, never negative. */
function calendarDaysBetween({ from, to }: { readonly from: Date; readonly to: Date }): number {
    // Both dates are read as UTC midnights, so every day lasts the same.
    const day = (instant: Date): number => Date.parse(getLocalDateString({ instant }));
    return Math.max(0, Math.round((day(to) - day(from)) / MS_PER_DAY));
}

/**
 * Refuses a proposal that cannot become an agreement, in this order: erased,
 * already converted, an open draft, expired without an answer, and any other
 * without an acceptance. The validity of an accepted one is not looked at.
 */
function assertConvertible({
    proposal,
    versions,
    now
}: {
    readonly proposal: SelectCommercialProposal;
    readonly versions: readonly SelectCommercialProposalVersion[];
    readonly now: Date;
}): void {
    assertNotErased(proposal);
    switch (resolveProposalStatus({ proposal, versions, now }).status) {
        case 'ACCEPTED':
            return;
        case 'CONVERTED':
            throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_ALREADY_CONVERTED });
        case 'DRAFT':
            throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_DRAFT_EXISTS });
        case 'EXPIRED':
            throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_EXPIRED });
        default:
            throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_ACCEPTED });
    }
}

/** What staff should know before offering (AC-6.3). Nothing here blocks. */
function findProblems({
    version,
    catalog
}: {
    readonly version: SelectCommercialProposalVersion;
    readonly catalog: ProposalCatalog;
}): CommercialProposalConversionProblem[] {
    const problems: CommercialProposalConversionProblem[] = version.content.lines.flatMap(
        (line, index) => findRetiredCatalogEntries({ line, path: `lines.${index}`, catalog })
    );
    const { amountMinor, paymentMethod } = version;
    if (
        paymentMethod === 'CARD' &&
        (amountMinor < PROVIDER_AMOUNT_FLOOR_MINOR || amountMinor > PROVIDER_AMOUNT_CEILING_MINOR)
    ) {
        problems.push({ code: 'AMOUNT_OUT_OF_BOUNDS', path: 'amountMinor' });
    }
    return problems;
}

/**
 * Reads the data an accepted proposal prefills the agreement wizard with.
 *
 * The customer is the linked account or `null`: the account of the recipient's
 * email is looked up by the wizard, never here.
 *
 * @param input.deps - The service's collaborators
 * @param input.id - The proposal
 * @param input.tx - Optional transaction
 * @returns The accepted version, its customer and its problems
 * @throws {ServiceError} `PROPOSAL_NOT_FOUND`, `PROPOSAL_ERASED`,
 *   `PROPOSAL_ALREADY_CONVERTED`, `PROPOSAL_DRAFT_EXISTS`, `PROPOSAL_EXPIRED` or
 *   `PROPOSAL_NOT_ACCEPTED`
 */
export async function readProposalConversion({
    deps,
    id,
    tx
}: {
    readonly deps: CommercialProposalServiceDeps;
    readonly id: string;
    readonly tx?: DrizzleClient;
}): Promise<CommercialProposalConversion> {
    // Versions first: an erasure in between is then seen on the proposal, and
    // blanked data never leaves as if it were real.
    const versions = await deps.versionModel.listByProposal({ proposalId: id, tx });
    const proposal = await deps.proposalModel.findById({ id, tx });
    if (!proposal) {
        throw proposalError({ reason: COMMERCIAL_PROPOSAL_REASONS.PROPOSAL_NOT_FOUND });
    }
    const now = deps.clock();
    assertConvertible({ proposal, versions, now });

    const accepted = versions.find((version) => version.id === proposal.outcomeVersionId);
    if (!accepted?.issuedAt || !proposal.outcomeAt) {
        // Unreachable: check constraints and a foreign key tie them.
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'The accepted version of the proposal is missing'
        );
    }
    // By id: the version that was quoted, even when a newer one is on sale.
    const [catalog, quoted] = await Promise.all([
        deps.catalogReader.readCatalog(),
        deps.catalogReader.readPlanVersions({
            planVersionIds: [...new Set(accepted.content.lines.map((line) => line.planVersionId))]
        })
    ]);

    // Parsing drops every column the response does not name.
    return CommercialProposalConversionSchema.parse({
        ...accepted,
        id,
        number: proposal.number,
        customer: {
            linkedUserId: proposal.linkedUserId,
            recipientEmail: accepted.recipientEmail,
            recipientName: accepted.recipientName
        },
        tradeName: accepted.recipientCompany ?? '',
        lines: accepted.content.lines,
        items: accepted.content.items,
        acceptedAt: proposal.outcomeAt,
        priceAgeDays: calendarDaysBetween({ from: accepted.issuedAt, to: now }),
        quotedPlans: quoted.map((version) => ({
            planVersionId: version.planVersionId,
            inheritsTouristVip: version.inheritsTouristVip,
            entitlements: version.baseEntitlements,
            limits: version.baseLimits
        })),
        problems: findProblems({ version: accepted, catalog })
    });
}
