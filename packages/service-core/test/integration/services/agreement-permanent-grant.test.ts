/** HOS-3588 (AC-9.1, AC-9.4): a permanent grant never steps on a vertical an agreement covers. */
import {
    and,
    type DrizzleClient,
    emailOutbox,
    eq,
    inArray,
    isNull,
    permanentGrants,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import type { VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { lockCustomerRow } from '../../../src/services/billing/agreement/lock-customer-row.js';
import {
    anchorPermanentGrantVertical,
    grantPermanentGrant,
    resumePermanentGrant
} from '../../../src/services/billing/grant/permanent-grant.service.js';
import {
    previewPermanentGrant,
    previewPermanentGrantAnchor
} from '../../../src/services/billing/grant/permanent-grant-preview.js';
import { runS13InTransaction } from '../../../src/services/billing/grant/permanent-grant-s13.js';
import { runGrantFanOutCheck } from '../../../src/services/billing/reconciliation/sweep/grant-fan-out-check.js';
import {
    type AgreementFixtureState,
    agreementFixtureNow,
    seedAgreement
} from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { waitForLockWaiters } from './support/agreement-lifecycle-fixtures.js';
import { addonPolicyFromTx, seedCoverageUser } from './support/coverage-fixtures.js';
import {
    currentFloorPolicy,
    grantSignerActor,
    seedGrantPlan,
    seedPermanentGrant
} from './support/permanent-grant-fixtures.js';

const V = 'accommodation' satisfies VerticalValue;
const OTHER = 'venue' satisfies VerticalValue;
const REFUSAL = {
    code: 'ALREADY_EXISTS',
    reason: 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT'
} as const;
const LIVE_STATES: readonly AgreementFixtureState[] = [
    'PENDING',
    'ACTIVE',
    'GRACE',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
];
const customers: string[] = [];

/** Ends what each case committed, so no later file reads a live agreement, grant or mark. */
afterEach(async () => {
    const ids = customers.splice(0);
    if (ids.length === 0) return;
    const db = getServiceTestDb();
    const rows = await db
        .select({ id: subscriptions.id, userId: subscriptions.userId })
        .from(subscriptions)
        .where(inArray(subscriptions.userId, ids));
    const rowIds = rows.map(({ id }) => id);
    if (rowIds.length > 0)
        await db
            .delete(reconciliationMarks)
            .where(inArray(reconciliationMarks.subscriptionId, rowIds));
    await db
        .update(subscriptions)
        .set({
            status: 'CANCELLED',
            graceStartedAt: null,
            graceEndsAt: null,
            serviceEndsAt: null
        })
        .where(inArray(subscriptions.userId, ids));
    for (const userId of ids)
        await db
            .update(permanentGrants)
            .set({
                revokedAt: agreementFixtureNow,
                revokedBy: userId,
                revocationReason: 'Fixture retired'
            })
            .where(
                and(
                    eq(permanentGrants.beneficiaryUserId, userId),
                    isNull(permanentGrants.revokedAt)
                )
            );
});
afterAll(closeServiceTestPool);

async function customer(): Promise<{ readonly userId: string; readonly signerId: string }> {
    const { userId } = await seedCoverageUser(getServiceTestDb());
    const { userId: signerId } = await seedCoverageUser(getServiceTestDb());
    customers.push(userId);
    return { userId, signerId };
}

function agreementOn(input: {
    readonly userId: string;
    readonly vertical: VerticalValue;
    readonly state?: AgreementFixtureState;
}) {
    return getServiceTestDb().transaction((tx) =>
        seedAgreement({
            tx,
            userId: input.userId,
            state: input.state ?? 'ACTIVE',
            lines: [{ vertical: input.vertical }]
        })
    );
}

/** Grant ports that record every provider call, notice, fact and coverage event. */
function recordingPorts() {
    const effects: string[] = [];
    const clock = { now: () => agreementFixtureNow };
    const provider = new Proxy(
        new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock }),
        {
            get(target, key) {
                const value: unknown = Reflect.get(target, key, target);
                if (typeof value !== 'function') return value;
                return (...args: unknown[]) => {
                    effects.push(`provider:${String(key)}`);
                    return Reflect.apply(value, target, args);
                };
            }
        }
    );
    return {
        effects,
        ports: {
            planPolicy: currentFloorPolicy,
            clock,
            provider,
            billingFacts: { emit: () => void effects.push('fact') },
            beforeCancelNotice: {
                beforeCancel: async () => {
                    effects.push('notice');
                    return 'SENT' as const;
                }
            },
            coverageNotices: {
                emitCoverageChanged: async () => {
                    effects.push('coverage');
                }
            },
            orphanhood: {
                addonPolicy: addonPolicyFromTx(getServiceTestDb()),
                listing: async () => {
                    throw new Error('no listing addon seeded');
                }
            }
        }
    };
}

async function written(userId: string) {
    const db = getServiceTestDb();
    return {
        rows: await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, userId))
            .orderBy(subscriptions.id),
        grants: await db
            .select()
            .from(permanentGrants)
            .where(eq(permanentGrants.beneficiaryUserId, userId)),
        mails: await db.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId))
    };
}

const settle = (promise: Promise<unknown>) =>
    promise.then(
        () => undefined,
        (error: unknown) => error
    );

async function grantInput(input: {
    readonly userId: string;
    readonly signerId: string;
    readonly verticals: readonly VerticalValue[];
}) {
    const anchors = [];
    for (const vertical of input.verticals)
        anchors.push({ vertical, ...(await seedGrantPlan(getServiceTestDb(), vertical)) });
    return {
        beneficiaryUserId: input.userId,
        actor: grantSignerActor(input.signerId),
        reason: 'HOS-3588 integration case',
        includesAddons: false,
        anchors
    };
}

describe('granting over an agreement (AC-9.1)', () => {
    it.each(
        LIVE_STATES
    )('refuses the act and its preview with a %s child, writing nothing', async (state) => {
        const { userId, signerId } = await customer();
        await agreementOn({ userId, vertical: V, state });
        // The vertical outside the agreement goes first: one covered vertical refuses them all.
        const input = await grantInput({ userId, signerId, verticals: [OTHER, V] });
        const before = await written(userId);
        const { effects, ports } = recordingPorts();

        expect(await settle(previewPermanentGrant(input, ports))).toMatchObject(REFUSAL);
        expect(await settle(grantPermanentGrant(input, ports))).toMatchObject(REFUSAL);

        expect(await written(userId)).toEqual(before);
        expect(effects).toEqual([]);
    });

    it('grants a vertical the agreement does not cover and leaves the agreement alone', async () => {
        const { userId, signerId } = await customer();
        await agreementOn({ userId, vertical: V });
        const input = await grantInput({ userId, signerId, verticals: [OTHER] });
        const before = await written(userId);

        await grantPermanentGrant(input, recordingPorts().ports);

        const after = await written(userId);
        expect(after.rows).toEqual(before.rows);
        expect(after.grants).toHaveLength(1);
    });

    it('refuses to anchor the agreement vertical to a live grant, preview included', async () => {
        const { userId, signerId } = await customer();
        const granted = await grantPermanentGrant(
            await grantInput({ userId, signerId, verticals: [OTHER] }),
            recordingPorts().ports
        );
        await agreementOn({ userId, vertical: V });
        const floor = await seedGrantPlan(getServiceTestDb(), V);
        const before = await written(userId);
        const { effects, ports } = recordingPorts();
        const anchor = {
            permanentGrantId: granted.permanentGrantId,
            actor: grantSignerActor(signerId),
            vertical: V,
            ...floor
        };

        expect(await settle(previewPermanentGrantAnchor(anchor, ports))).toMatchObject(REFUSAL);
        expect(await settle(anchorPermanentGrantVertical(anchor, ports))).toMatchObject(REFUSAL);

        expect(await written(userId)).toEqual(before);
        expect(effects).toEqual([]);
    });
});

/** A transaction that did its work and holds its locks until it is released. */
async function heldTransaction(work: (tx: DrizzleClient) => Promise<void>) {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let ready = () => {};
    let failed: (error: unknown) => void = () => {};
    const worked = new Promise<void>((resolve, reject) => {
        ready = resolve;
        failed = reject;
    });
    const committed = getServiceTestDb().transaction(async (tx) => {
        await work(tx).catch((error: unknown) => {
            failed(error);
            throw error;
        });
        ready();
        await gate;
    });
    committed.catch(() => {});
    await worked;
    return {
        commit: async () => {
            release();
            await committed;
        }
    };
}

describe('a grant and an agreement at the same time (AC-9.4)', () => {
    it('waits for whoever holds the customer row and then refuses', async () => {
        const { userId, signerId } = await customer();
        const input = await grantInput({ userId, signerId, verticals: [V] });
        const agreement = await heldTransaction(async (tx) => {
            await lockCustomerRow({ tx, userId });
            await seedAgreement({ tx, userId, lines: [{ vertical: V }] });
        });
        const { effects, ports } = recordingPorts();

        const grant = settle(grantPermanentGrant(input, ports));
        await waitForLockWaiters();
        await agreement.commit();

        expect(await grant).toMatchObject(REFUSAL);
        expect((await written(userId)).grants).toEqual([]);
        expect(effects).toEqual([]);
    });

    it('makes the agreement wait and read the grant that got there first', async () => {
        const { userId, signerId } = await customer();
        const grant = await heldTransaction(async (tx) => {
            const { grantId } = await seedPermanentGrant(tx, {
                beneficiaryUserId: userId,
                grantedBy: signerId,
                anchors: [{ vertical: V }]
            });
            await runS13InTransaction(
                {
                    tx,
                    permanentGrantId: grantId,
                    beneficiaryUserId: userId,
                    verticals: [V],
                    now: agreementFixtureNow,
                    actorId: signerId
                },
                { orphanhood: recordingPorts().ports.orphanhood }
            );
        });

        const grantsSeenByAgreement = getServiceTestDb().transaction(async (tx) => {
            await lockCustomerRow({ tx, userId });
            return tx
                .select({ id: permanentGrants.id })
                .from(permanentGrants)
                .where(eq(permanentGrants.beneficiaryUserId, userId));
        });
        await waitForLockWaiters();
        await grant.commit();

        expect(await grantsSeenByAgreement).toHaveLength(1);
    });

    it('does not make an insert that only references the customer wait', async () => {
        const { userId } = await customer();
        const holder = await heldTransaction((tx) => lockCustomerRow({ tx, userId }));

        // A foreign key takes KEY SHARE on the user; this would hang behind a FOR UPDATE.
        await getServiceTestDb().transaction(async (tx) => {
            await tx.execute("set local lock_timeout = '2s'");
            await tx.execute(`select id from users where id = '${userId}' for key share`);
        });

        await holder.commit();
    });
});

describe('a grant and an agreement that coexist anyway (MOT:10)', () => {
    it('opens the fan-out mark on the child, and resuming the grant never cancels it', async () => {
        const { userId, signerId } = await customer();
        const { childIds, payerId } = await agreementOn({ userId, vertical: V });
        const childId = childIds[0] as string;
        const { grantId } = await seedPermanentGrant(getServiceTestDb(), {
            beneficiaryUserId: userId,
            grantedBy: signerId,
            anchors: [{ vertical: V }]
        });
        const before = await written(userId);

        await runGrantFanOutCheck({ correlationId: crypto.randomUUID() }, {});

        const marks = await getServiceTestDb()
            .select({
                subscriptionId: reconciliationMarks.subscriptionId,
                reason: reconciliationMarks.reason
            })
            .from(reconciliationMarks)
            .where(inArray(reconciliationMarks.subscriptionId, [childId, payerId]));
        expect(marks).toEqual([{ subscriptionId: childId, reason: 'FAN_OUT_DE_GRANT_INCOMPLETO' }]);
        expect(await written(userId)).toEqual(before);

        const { effects, ports } = recordingPorts();
        const resumed = resumePermanentGrant(
            { permanentGrantId: grantId, actor: grantSignerActor(signerId) },
            ports
        );

        expect(await settle(resumed)).toMatchObject(REFUSAL);
        expect(await written(userId)).toEqual(before);
        expect(effects).toEqual([]);
    });
});
