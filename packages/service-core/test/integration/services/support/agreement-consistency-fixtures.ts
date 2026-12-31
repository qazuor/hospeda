/** Fixtures of the add-on and Tourist VIP checks of the agreement consistency run (HOS-3602). */
import {
    billingOptions,
    type DrizzleClient,
    inArray,
    plans,
    planVersions,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import {
    type AgreementListingReader,
    runAgreementConsistencyCheck
} from '../../../../src/services/billing/agreement/agreement-consistency-check.ts';
import { agreementFixtureNow as now } from '../agreement-fixtures.ts';
import { seedOrphanInstance } from './addon-orphan-fixtures.ts';
import { nextPlanVersionRank } from './plan-version-rank.js';

/** A live non-agreement `PRINCIPAL` whose plan version inherits Tourist VIP. */
export async function seedVipPrincipal(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly vertical: string;
        readonly status?: string;
        readonly inheritsTouristVip?: boolean;
    }
): Promise<{ readonly subscriptionId: string }> {
    const [plan] = await tx
        .insert(plans)
        .values({
            vertical: input.vertical,
            slug: `vip-${crypto.randomUUID()}`,
            name: 'VIP plan'
        })
        .returning({ id: plans.id });
    const [version] = await tx
        .insert(planVersions)
        .values({
            planId: plan?.id ?? '',
            vertical: input.vertical,
            rank: nextPlanVersionRank(),
            sellable: false,
            current: true,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: input.inheritsTouristVip ?? true
        })
        .returning({ id: planVersions.id });
    const [option] = await tx
        .insert(billingOptions)
        .values({
            planVersionId: version?.id ?? '',
            cycle: 'monthly',
            amount: 250000,
            currency: 'ARS'
        })
        .returning({ id: billingOptions.id });
    const [row] = await tx
        .insert(subscriptions)
        .values({
            userId: input.userId,
            vertical: input.vertical,
            planVersionId: version?.id ?? '',
            billingOptionId: option?.id ?? '',
            paymentMethod: 'CARD',
            status: input.status ?? 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning({ id: subscriptions.id });
    if (!row) throw new Error('vip principal missing');
    return { subscriptionId: row.id };
}

/** A live add-on of `venue` that targets a subscription or a listing. */
export async function seedAddon(
    tx: DrizzleClient,
    input: {
        readonly ownerId: string;
        readonly targetId: string | undefined;
        readonly scopeType?: 'VERTICAL_SUBSCRIPTION' | 'LISTING';
        readonly status?: string;
    }
): Promise<void> {
    if (!input.targetId) throw new Error('The add-on needs a target');
    await seedOrphanInstance(tx, {
        ownerId: input.ownerId,
        scopeType: input.scopeType ?? 'VERTICAL_SUBSCRIPTION',
        compatibleVerticals: ['venue'],
        status: input.status ?? 'ACTIVE',
        targetId: input.targetId
    });
}

/** Runs the whole check and keeps only the fixture's ids. */
export async function check(input: {
    readonly db: DrizzleClient;
    readonly of: readonly string[];
    readonly dryRun?: boolean;
    readonly listingsInVertical?: AgreementListingReader;
}) {
    const { listingsInVertical } = input;
    const result = await runAgreementConsistencyCheck(
        { now, dryRun: input.dryRun ?? false, db: input.db },
        {
            coverageNotices: { emitCoverageChanged: async () => undefined },
            ...(listingsInVertical ? { listingsInVertical } : {})
        }
    );
    const mine = (list: readonly string[]) => list.filter((id) => input.of.includes(id)).sort();
    const failed = [
        ...mine(result.addonOnChild.failedPayerIds),
        ...mine(result.duplicatedTouristVip.failedPayerIds)
    ];
    return {
        addon: mine(result.addonOnChild.subscriptionIds),
        vip: mine(result.duplicatedTouristVip.subscriptionIds),
        ...(failed.length > 0 ? { failed } : {})
    };
}

/** The rows of one committed agreement the whole check would act on; none when it is coherent. */
export async function consistencyFindings(input: {
    readonly payerId: string;
    readonly childIds: readonly string[];
    readonly now: Date;
}): Promise<readonly string[]> {
    const {
        dryRun: _dryRun,
        offerExpiry: _offerExpiry,
        ...checks
    } = await runAgreementConsistencyCheck(
        { now: input.now, dryRun: true },
        { listingsInVertical: async () => [] }
    );
    const mine = new Set([input.payerId, ...input.childIds]);
    return Object.values(checks)
        .flatMap((result) => [...result.subscriptionIds, ...result.failedPayerIds])
        .filter((id) => mine.has(id));
}

/** The open marks of the given subscription ids. */
export async function marksOf(tx: DrizzleClient, subscriptionIds: readonly string[]) {
    return tx
        .select({
            subscriptionId: reconciliationMarks.subscriptionId,
            reason: reconciliationMarks.reason,
            liftedAt: reconciliationMarks.liftedAt
        })
        .from(reconciliationMarks)
        .where(inArray(reconciliationMarks.subscriptionId, [...subscriptionIds]));
}
