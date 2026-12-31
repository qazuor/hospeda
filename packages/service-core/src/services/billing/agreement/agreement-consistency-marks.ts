/**
 * Checks (b) and (e) of the agreement consistency job: mark only. Each reads unlocked and opens
 * its subject mark on what it read, without re-reading under a lock.
 */
import {
    type AgreementAddonTargetRow,
    type DrizzleClient,
    findDuplicatedTouristVipPrincipals,
    findLiveAgreementAddonTargets,
    findLiveAgreementChildren,
    type ReconciliationMarkReason
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { LISTING_VERTICALS, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service';
import type {
    AgreementCheckResult,
    AgreementConsistencyCheckPorts,
    AgreementListingReader
} from './agreement-consistency-check.ts';

const logger = createLogger('agreement-consistency-check');

/** Opens (or accumulates) one subject mark under the caller's transaction, without a write. */
async function openSubjectMark(
    input: { readonly tx: DrizzleClient; readonly subscriptionId: string },
    reason: ReconciliationMarkReason
): Promise<void> {
    await openReconciliationMark({
        tx: input.tx,
        subject: { kind: 'SUBSCRIPTION', subscriptionId: input.subscriptionId },
        reason,
        actor: { type: 'job' },
        correlationId: crypto.randomUUID()
    });
}

/** The children whose vertical holds a listing one of these add-ons targets, one read per vertical. */
async function matchListingTargets(input: {
    readonly targets: readonly AgreementAddonTargetRow[];
    readonly childOf: (key: { ownerId: string; vertical: string }) => string | undefined;
    readonly readListings?: AgreementListingReader;
}): Promise<{ readonly childIds: readonly string[]; readonly unreadChildIds: readonly string[] }> {
    const { targets, childOf, readListings } = input;
    if (targets.length === 0) return { childIds: [], unreadChildIds: [] };
    if (!readListings)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Agreement consistency check (b) cannot resolve a LISTING add-on without a listing reader',
            undefined,
            'AGREEMENT_CONSISTENCY_LISTING_PORT_MISSING'
        );
    const childIds: string[] = [];
    const unreadChildIds: string[] = [];
    for (const vertical of LISTING_VERTICALS) {
        const candidates = targets.flatMap(({ ownerId, targetId }) => {
            const childId = childOf({ ownerId, vertical });
            return childId && targetId ? [{ childId, listingId: targetId }] : [];
        });
        if (candidates.length === 0) continue;
        try {
            const found = new Set(
                await readListings({
                    vertical,
                    listingIds: [...new Set(candidates.map(({ listingId }) => listingId))]
                })
            );
            for (const { childId, listingId } of candidates)
                if (found.has(listingId)) childIds.push(childId);
        } catch (error) {
            unreadChildIds.push(...candidates.map(({ childId }) => childId));
            logger.error(
                { error, vertical },
                'Agreement consistency check could not read the listings of a vertical; retried next run',
                { capture: true }
            );
        }
    }
    return { childIds, unreadChildIds };
}

/**
 * Check (b), AC-6.17: every live `VERTICAL_SUBSCRIPTION`/`LISTING` add-on that targets a child,
 * or a title of a child's vertical, opens MOT:28 on that child. `USER`-scope add-ons are never
 * selected, and nothing is cancelled. A `VERTICAL_SUBSCRIPTION` target is matched by the vertical
 * of its anchored subscription (an old, ended title of the same vertical and customer matches
 * too); the `LISTING` targets are read together, once per vertical that has a child to mark. A
 * vertical whose listings cannot be read reports its children as failed and stops nothing else.
 * Each subject mark opens in its own transaction and rolls back alone.
 */
export async function runAddonOnChildCheck(input: {
    readonly db: DrizzleClient;
    readonly dryRun: boolean;
    readonly ports: Pick<AgreementConsistencyCheckPorts, 'listingsInVertical'>;
}): Promise<AgreementCheckResult> {
    const targets = await findLiveAgreementAddonTargets({ db: input.db });
    const children = await findLiveAgreementChildren({ db: input.db });
    const childByOwnerVertical = new Map(
        children.map((child) => [`${child.userId}|${child.vertical}`, child.childId])
    );
    const childOf = (key: { ownerId: string; vertical: string }) =>
        childByOwnerVertical.get(`${key.ownerId}|${key.vertical}`);
    const matched = new Set<string>();
    for (const { scopeType, ownerId, targetVertical } of targets) {
        if (scopeType !== 'VERTICAL_SUBSCRIPTION' || !targetVertical) continue;
        const childId = childOf({ ownerId, vertical: targetVertical });
        if (childId) matched.add(childId);
    }
    const listings = await matchListingTargets({
        targets: targets.filter(({ scopeType }) => scopeType === 'LISTING'),
        childOf,
        readListings: input.ports.listingsInVertical
    });
    for (const childId of listings.childIds) matched.add(childId);
    // A child another add-on already matched is marked now; only the undecided ones failed.
    const unread = [...new Set(listings.unreadChildIds)].filter((id) => !matched.has(id));
    if (input.dryRun) return { subscriptionIds: [...matched], failedPayerIds: unread };
    const subscriptionIds: string[] = [];
    const failedPayerIds: string[] = [...unread];
    for (const childId of matched) {
        try {
            await openSubjectMark(
                { tx: input.db, subscriptionId: childId },
                'ADDON_SOBRE_HIJA_DE_ACUERDO'
            );
            subscriptionIds.push(childId);
            logger.error(
                { error: new Error('Agreement child is targeted by a live add-on'), childId },
                'Agreement child is targeted by a live add-on',
                { capture: true }
            );
        } catch (error) {
            failedPayerIds.push(childId);
            logger.error(
                { error, childId },
                'Agreement consistency check failed to mark an add-on-targeted child; retried next run',
                { capture: true }
            );
        }
    }
    return { subscriptionIds, failedPayerIds };
}

/**
 * Check (e), AC-6.18: a customer with a live agreement child in `tourist` AND a live non-agreement
 * `PRINCIPAL` whose plan version inherits Tourist VIP opens MOT:29 on that `PRINCIPAL`. Read-only:
 * neither row is written. Each subject mark opens in its own transaction and rolls back alone.
 */
export async function runDuplicatedTouristVipCheck(input: {
    readonly db: DrizzleClient;
    readonly dryRun: boolean;
}): Promise<AgreementCheckResult> {
    const rows = await findDuplicatedTouristVipPrincipals({ db: input.db });
    if (input.dryRun)
        return { subscriptionIds: rows.map((row) => row.principalId), failedPayerIds: [] };
    const subscriptionIds: string[] = [];
    const failedPayerIds: string[] = [];
    for (const { principalId } of rows) {
        try {
            await openSubjectMark(
                { tx: input.db, subscriptionId: principalId },
                'VIP_TURISTA_DUPLICADO_POR_ACUERDO'
            );
            subscriptionIds.push(principalId);
            logger.error(
                {
                    error: new Error(
                        'Agreement tourist child duplicates a VIP-inheriting principal'
                    ),
                    principalId
                },
                'Agreement tourist child duplicates a VIP-inheriting principal',
                { capture: true }
            );
        } catch (error) {
            failedPayerIds.push(principalId);
            logger.error(
                { error, principalId },
                'Agreement consistency check failed to mark a duplicated Tourist VIP; retried next run',
                { capture: true }
            );
        }
    }
    return { subscriptionIds, failedPayerIds };
}
