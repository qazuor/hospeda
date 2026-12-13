/**
 * Owner-facing read of the live permanent-grant anchors, with their catalog
 * titles. Lives apart from `grant-sources.ts` on purpose: that file feeds the
 * coverage resolver and must stay free of catalog reads (B9a composition guard).
 */
import type { CoverageArgs } from '@repo/billing-verticals-contract';
import {
    and,
    eq,
    getDb,
    isNull,
    permanentGrantVerticals,
    permanentGrants,
    plans,
    type DrizzleClient
} from '@repo/db';

/** Reads the live anchors used by effective coverage, with their catalog titles for the owner. */
export async function readLiveGrantAnchors(args: {
    readonly userId: string;
    readonly vertical?: CoverageArgs['vertical'];
    readonly tx?: DrizzleClient;
}) {
    const db = args.tx ?? getDb();
    return db
        .select({
            vertical: permanentGrantVerticals.vertical,
            plan: { slug: plans.slug, name: plans.name },
            reason: permanentGrants.reason,
            floorPlanVersionId: permanentGrantVerticals.floorPlanVersionId,
            createdAt: permanentGrantVerticals.createdAt
        })
        .from(permanentGrantVerticals)
        .innerJoin(
            permanentGrants,
            eq(permanentGrants.id, permanentGrantVerticals.permanentGrantId)
        )
        .innerJoin(plans, eq(plans.id, permanentGrantVerticals.planId))
        .where(
            and(
                eq(permanentGrants.beneficiaryUserId, args.userId),
                args.vertical ? eq(permanentGrantVerticals.vertical, args.vertical) : undefined,
                isNull(permanentGrants.revokedAt)
            )
        );
}
