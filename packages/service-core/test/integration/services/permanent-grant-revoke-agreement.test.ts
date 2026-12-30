/**
 * HOS-4522 meets HOS-2211: a live agreement child is a plan, so revoking a permanent grant keeps
 * the paid addon it covers and ends it once the child is not live.
 *
 * The child is seeded directly after the grant: a grant and an agreement refuse each other in the
 * same vertical.
 */
import { addonInstances, agreements, agreementVersions, eq, sql, subscriptions } from '@repo/db';
import { VerticalEnum, type VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { previewPermanentGrantRevocation } from '../../../src/services/billing/grant/permanent-grant-preview.js';
import { revokePermanentGrant } from '../../../src/services/billing/grant/permanent-grant-revoke.js';
import { type AgreementFixtureState, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { grantSignerActor } from './support/permanent-grant-fixtures.js';
import {
    createScopeRevokeScenario,
    retireScopeRevokeScenarios
} from './support/permanent-grant-revoke-scope-fixtures.js';

type Scenario = Awaited<ReturnType<typeof createScopeRevokeScenario>>;
type Scope = 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';

const LIVE_STATES: readonly AgreementFixtureState[] = [
    'PENDING',
    'ACTIVE',
    'GRACE',
    'CANCEL_SCHEDULED',
    'SUSPENDED'
];
const agreementUserIds: string[] = [];

afterAll(closeServiceTestPool);
afterEach(async () => {
    const db = getServiceTestDb();
    // Agreement rows are guarded by triggers; this worker's database is disposable.
    for (const userId of agreementUserIds.splice(0))
        await db.transaction(async (tx) => {
            await tx.execute(sql`SET LOCAL session_replication_role = replica`);
            const own = await tx
                .select({ id: agreements.id })
                .from(agreements)
                .where(eq(agreements.customerUserId, userId));
            await tx.delete(subscriptions).where(eq(subscriptions.userId, userId));
            for (const { id } of own) {
                await tx.execute(
                    sql`DELETE FROM agreement_version_line WHERE agreement_version_id IN (SELECT id FROM agreement_version WHERE agreement_id = ${id})`
                );
                await tx.execute(
                    sql`DELETE FROM agreement_version_item WHERE agreement_version_id IN (SELECT id FROM agreement_version WHERE agreement_id = ${id})`
                );
                await tx.delete(agreementVersions).where(eq(agreementVersions.agreementId, id));
                await tx.delete(agreements).where(eq(agreements.id, id));
            }
        });
    await retireScopeRevokeScenarios();
});

/** A revocable grant over one paid addon, plus an agreement child of the beneficiary. */
async function scenarioWithChild(input: {
    readonly scopeType: Scope;
    readonly state: AgreementFixtureState;
    readonly vertical?: VerticalValue;
}) {
    const s = await createScopeRevokeScenario({
        scopeType: input.scopeType,
        includesAddons: false
    });
    agreementUserIds.push(s.userId);
    const { childIds } = await getServiceTestDb().transaction((tx) =>
        seedAgreement({
            tx,
            userId: s.userId,
            state: input.state,
            lines: [{ vertical: input.vertical ?? VerticalEnum.ACCOMMODATION }]
        })
    );
    return { s, childId: childIds[0] as string };
}

/** Point a VERTICAL_SUBSCRIPTION addon at another subscription row. */
async function retarget(s: Scenario, subscriptionId: string): Promise<void> {
    await getServiceTestDb()
        .update(addonInstances)
        .set({ targetId: subscriptionId })
        .where(eq(addonInstances.id, s.addon.instanceId));
}

/** Preview, then revoke, and read what both did to the addon and to its debit. */
async function previewAndRevoke(s: Scenario) {
    const actor = grantSignerActor(s.signerId);
    const permanentGrantId = s.grant.permanentGrantId;
    const preview = await previewPermanentGrantRevocation({ permanentGrantId, actor }, s.ports);
    const result = await revokePermanentGrant(
        { permanentGrantId, reason: 'agreement cover', actor },
        s.ports
    );
    const [instance] = await getServiceTestDb()
        .select({ status: addonInstances.status })
        .from(addonInstances)
        .where(eq(addonInstances.id, s.addon.instanceId));
    return {
        previewed: preview.addonsTurnedOff.map(({ addonInstanceId }) => addonInstanceId),
        cancelled: result.cancelledAddonInstanceIds,
        instance: instance?.status,
        providerCancels: s.cancel.mock.calls.filter(
            ([call]) => call.authorizationId === s.addon.authorizationId
        ).length
    };
}

const kept = { previewed: [], cancelled: [], instance: 'ACTIVE', providerCancels: 0 };
const ended = (s: Scenario) => ({
    previewed: [s.addon.instanceId],
    cancelled: [s.addon.instanceId],
    instance: 'CANCELLED',
    providerCancels: 1
});

/** LISTING is covered by the child of its vertical, USER by one of another compatible vertical. */
const COVERED = [
    ['LISTING', VerticalEnum.ACCOMMODATION],
    ['USER', VerticalEnum.VENUE]
] as const;

describe('revoking a grant while the beneficiary has an agreement child', () => {
    describe.each(COVERED)('%s addon, child in %s', (scopeType, vertical) => {
        it.each(LIVE_STATES)('is kept while the child is %s', async (state) => {
            const { s } = await scenarioWithChild({ scopeType, state, vertical });

            expect(await previewAndRevoke(s)).toEqual(kept);
        });

        it('ends once the child is cancelled', async () => {
            const { s } = await scenarioWithChild({ scopeType, state: 'CANCELLED', vertical });

            expect(await previewAndRevoke(s)).toEqual(ended(s));
        });
    });

    it('ends a LISTING addon when the live child is of a vertical it does not cover', async () => {
        const { s } = await scenarioWithChild({
            scopeType: 'LISTING',
            state: 'ACTIVE',
            vertical: VerticalEnum.VENUE
        });

        expect(await previewAndRevoke(s)).toEqual(ended(s));
    });

    describe('VERTICAL_SUBSCRIPTION addon', () => {
        it.each(LIVE_STATES)('is kept while its target child is %s', async (state) => {
            const { s, childId } = await scenarioWithChild({
                scopeType: 'VERTICAL_SUBSCRIPTION',
                state
            });
            await retarget(s, childId);

            expect(await previewAndRevoke(s)).toEqual(kept);
        });

        it('ends once its target child is cancelled', async () => {
            const { s, childId } = await scenarioWithChild({
                scopeType: 'VERTICAL_SUBSCRIPTION',
                state: 'CANCELLED'
            });
            await retarget(s, childId);

            expect(await previewAndRevoke(s)).toEqual(ended(s));
        });

        // It follows its target, as with any other plan: a child it does not target is no cover.
        it('ends when its target is dead, even with a live child in that vertical', async () => {
            const { s } = await scenarioWithChild({
                scopeType: 'VERTICAL_SUBSCRIPTION',
                state: 'ACTIVE'
            });

            expect(await previewAndRevoke(s)).toEqual(ended(s));
        });
    });
});
