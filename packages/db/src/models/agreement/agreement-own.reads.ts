import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, or } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    agreements,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions
} from '../../schemas/vertical/agreement.dbschema.ts';
import { agreementResponseStates } from '../../schemas/vertical/agreement-response.dbschema.ts';
import { idempotencyKeys } from '../../schemas/vertical/idempotency-key.dbschema.ts';
import { plans, planVersions } from '../../schemas/vertical/plan-catalog.dbschema.ts';
import {
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { agreementModel } from './agreement.model.ts';

/**
 * Customer-scoped read-only snapshot for My account. Lines, items, complements and creation
 * results are fetched in batches: adding lines never adds queries. No row lock is taken.
 */
export async function readOwnAgreementRows(input: {
    readonly userId: string;
    readonly tx?: DrizzleClient;
}) {
    const db = input.tx ?? getDb();
    // An offer withdrawn while a preapproval may still charge stays visible until that is over.
    const closing = and(
        eq(agreements.status, 'WITHDRAWN'),
        exists(
            db
                .select({ id: agreementResponseStates.agreementVersionId })
                .from(agreementResponseStates)
                .where(
                    and(
                        eq(agreementResponseStates.agreementVersionId, agreementVersions.id),
                        isNotNull(agreementResponseStates.exitRequestedAt),
                        isNull(agreementResponseStates.exitCompletedAt)
                    )
                )
        )
    );
    const entries = await db
        .select({ agreement: agreements, version: agreementVersions, payer: subscriptions })
        .from(agreements)
        .innerJoin(
            agreementVersions,
            and(
                eq(agreementVersions.agreementId, agreements.id),
                or(
                    and(eq(agreements.status, 'OFFERED'), eq(agreementVersions.status, 'OFFERED')),
                    and(eq(agreements.status, 'ACTIVE'), eq(agreementVersions.status, 'ACTIVE')),
                    closing
                )
            )
        )
        .leftJoin(
            subscriptions,
            and(
                eq(subscriptions.agreementVersionId, agreementVersions.id),
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        )
        .where(
            and(
                eq(agreements.customerUserId, input.userId),
                or(
                    eq(agreements.status, 'OFFERED'),
                    and(eq(agreements.status, 'ACTIVE'), isNotNull(subscriptions.id)),
                    eq(agreements.status, 'WITHDRAWN')
                )
            )
        )
        .orderBy(asc(agreements.status), asc(agreements.id));
    const versionIds = entries.map(({ version }) => version.id);
    if (!versionIds.length)
        return { entries, lines: [], items: [], complements: [], pending: [], keys: [] };
    const lines = await db
        .select({
            versionId: agreementVersionLines.agreementVersionId,
            vertical: agreementVersionLines.vertical,
            planVersionId: agreementVersionLines.planVersionId,
            planName: plans.name,
            planSlug: plans.slug
        })
        .from(agreementVersionLines)
        .innerJoin(planVersions, eq(planVersions.id, agreementVersionLines.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(inArray(agreementVersionLines.agreementVersionId, versionIds))
        .orderBy(asc(agreementVersionLines.vertical));
    const items = await db
        .select()
        .from(agreementVersionItems)
        .where(inArray(agreementVersionItems.agreementVersionId, versionIds))
        .orderBy(asc(agreementVersionItems.position));
    const complements = await agreementModel.findComplements({
        tx: db,
        planVersionIds: lines.map(({ planVersionId }) => planVersionId)
    });
    const pending = await db
        .select()
        .from(agreementVersions)
        .where(
            and(
                inArray(
                    agreementVersions.agreementId,
                    entries.map(({ agreement }) => agreement.id)
                ),
                eq(agreementVersions.status, 'APPLYING')
            )
        );
    const payerIds = entries.flatMap(({ payer }) => (payer ? [payer.id] : []));
    const keys = payerIds.length
        ? await db
              .select()
              .from(idempotencyKeys)
              .where(
                  and(
                      inArray(idempotencyKeys.subjectId, payerIds),
                      eq(idempotencyKeys.operation, 'PREAPPROVAL_CREATE')
                  )
              )
              .orderBy(desc(idempotencyKeys.createdAt), desc(idempotencyKeys.key))
        : [];
    return { entries, lines, items, complements, pending, keys };
}
