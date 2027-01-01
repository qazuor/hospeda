/** HOS-3387 (AC-6.12, AC-6.14): staff realigns an agreement's drifted children to its payer. */
import {
    agreementVersions,
    type DrizzleClient,
    eq,
    inArray,
    reconciliationMarks,
    subscriptions,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.ts';
import { realignAgreementChildren } from '../../../src/services/billing/agreement/realign-agreement-children.service.ts';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.ts';
import { driftChild, agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.ts';
import { readAgreementEnd, seedSystemUser } from './support/agreement-end-fixtures.ts';
import { waitForBlockedBackends } from './support/lock-waiters.ts';

afterAll(closeServiceTestPool);

const STAFF_ID = '22222222-2222-4222-8222-222222222222';
const actor = { id: STAFF_ID, roles: [], permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] };

async function seedStaff(tx: DrizzleClient) {
    await tx
        .insert(users)
        .values({ id: STAFF_ID, slug: 'realign-staff', email: 'realign-staff@example.test' })
        .onConflictDoNothing();
}

async function openMismatch(tx: DrizzleClient, childId: string) {
    await openReconciliationMark({
        tx,
        subject: { kind: 'SUBSCRIPTION', subscriptionId: childId },
        reason: 'HIJA_DE_ACUERDO_DESALINEADA',
        actor: { type: 'job' },
        correlationId: crypto.randomUUID()
    });
}

/** Runs the realign act and keeps the coverage events it emitted after commit. */
async function realign(tx: DrizzleClient, agreementId: string) {
    const events: { userId: string; vertical: string; change: string }[] = [];
    const result = await realignAgreementChildren(
        { actor, agreementId, now, db: tx },
        { coverageNotices: { emitCoverageChanged: async (event) => void events.push(event) } }
    );
    return { result, events };
}

async function childRow(tx: DrizzleClient, childId: string) {
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.id, childId));
    return row;
}

describe('staff realign of agreement children (AC-6.12, AC-6.14)', () => {
    it('writes a drifted GRACE_PERIOD child back to the ACTIVE payer and lifts its mark', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            const f = await seedAgreement({
                tx,
                lines: [{ vertical: 'venue' }, { vertical: 'accommodation' }]
            });
            const drifted = f.childIds[0] as string;
            const consistent = f.childIds[1] as string;
            await tx
                .update(subscriptions)
                .set({ graceStartedAt: now, graceEndsAt: new Date(now.getTime() + 86_400_000) })
                .where(eq(subscriptions.id, drifted));
            await driftChild({ tx, childId: drifted, status: 'GRACE_PERIOD' });
            await openMismatch(tx, drifted);
            const before = await readAgreementEnd(tx, f);

            const { result, events } = await realign(tx, f.agreementId);

            expect(result.realigned).toEqual([
                { childId: drifted, from: 'GRACE_PERIOD', to: 'ACTIVE' }
            ]);
            const row = await childRow(tx, drifted);
            expect(row).toMatchObject({
                status: 'ACTIVE',
                graceStartedAt: null,
                graceEndsAt: null
            });
            const consistentRow = await childRow(tx, consistent);
            expect(consistentRow).toMatchObject({ status: 'ACTIVE' });
            expect(events).toEqual([
                {
                    userId: f.userId,
                    vertical: 'venue',
                    sourceType: 'SUBSCRIPTION',
                    change: 'CHANGED'
                }
            ]);
            const end = await readAgreementEnd(tx, f);
            expect(end.payer).toEqual(before.payer);
            expect(end.agreement).toEqual(before.agreement);
            expect(end.marks).toHaveLength(1);
            expect(end.marks[0]).toMatchObject({
                subscriptionId: drifted,
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: now,
                liftedBy: STAFF_ID
            });
            expect(end.losses).toEqual([]);
        });
    });

    it('closes a live child under a terminal payer with coverage loss', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            await seedSystemUser(tx);
            const f = await seedAgreement({
                tx,
                state: 'CANCELLED',
                lines: [{ vertical: 'venue' }]
            });
            const childId = f.childIds[0] as string;
            await driftChild({ tx, childId, status: 'GRACE_PERIOD' });
            await tx
                .update(subscriptions)
                .set({ graceStartedAt: now, graceEndsAt: new Date(now.getTime() + 86_400_000) })
                .where(eq(subscriptions.id, childId));

            const { result, events } = await realign(tx, f.agreementId);

            expect(result.realigned).toEqual([{ childId, from: 'GRACE_PERIOD', to: 'CANCELLED' }]);
            expect(await childRow(tx, childId)).toMatchObject({ status: 'CANCELLED' });
            expect(events).toEqual([
                {
                    userId: f.userId,
                    vertical: 'venue',
                    sourceType: 'SUBSCRIPTION',
                    change: 'CHANGED'
                }
            ]);
            const end = await readAgreementEnd(tx, f);
            expect(end.losses.map((loss) => loss.vertical)).toEqual(['venue']);
        });
    });

    it('returns nothing and writes nothing when every child matches', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            const f = await seedAgreement({ tx, lines: [{ vertical: 'venue' }] });
            const before = await readAgreementEnd(tx, f);

            const { result, events } = await realign(tx, f.agreementId);

            expect(result.realigned).toEqual([]);
            expect(events).toEqual([]);
            expect(await readAgreementEnd(tx, f)).toEqual(before);
        });
    });

    it('answers 409 AGREEMENT_NO_PAYER for an agreement that never had a payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            for (const childId of f.childIds)
                await tx.delete(subscriptions).where(eq(subscriptions.id, childId));
            await tx.delete(subscriptions).where(eq(subscriptions.id, f.payerId));

            await expect(realign(tx, f.agreementId)).rejects.toMatchObject({
                reason: 'AGREEMENT_NO_PAYER'
            });
        });
    });

    it('answers 409 AGREEMENT_PAYER_STATE_UNSUPPORTED for a PAUSED payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            const f = await seedAgreement({ tx, lines: [{ vertical: 'venue' }] });
            await tx
                .update(subscriptions)
                .set({ status: 'PAUSED' })
                .where(eq(subscriptions.id, f.payerId));
            const childId = f.childIds[0] as string;
            await driftChild({ tx, childId, status: 'SUSPENDED' });
            const before = await readAgreementEnd(tx, f);

            await expect(realign(tx, f.agreementId)).rejects.toMatchObject({
                reason: 'AGREEMENT_PAYER_STATE_UNSUPPORTED'
            });
            expect(await readAgreementEnd(tx, f)).toEqual(before);
        });
    });

    it('realigns two drifted children in one transaction', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            const f = await seedAgreement({
                tx,
                lines: [
                    { vertical: 'venue' },
                    { vertical: 'experience' },
                    { vertical: 'accommodation' }
                ]
            });
            const first = f.childIds[0] as string;
            const second = f.childIds[1] as string;
            await driftChild({ tx, childId: first, status: 'SUSPENDED' });
            await driftChild({ tx, childId: second, status: 'CANCEL_SCHEDULED' });
            await openMismatch(tx, first);

            const { result } = await realign(tx, f.agreementId);

            expect(result.realigned.map((row) => [row.childId, row.from, row.to]).sort()).toEqual(
                [
                    [first, 'SUSPENDED', 'ACTIVE'],
                    [second, 'CANCEL_SCHEDULED', 'ACTIVE']
                ].sort()
            );
            expect(await childRow(tx, first)).toMatchObject({ status: 'ACTIVE' });
            expect(await childRow(tx, second)).toMatchObject({
                status: 'ACTIVE',
                serviceEndsAt: null
            });
            const end = await readAgreementEnd(tx, f);
            expect(end.marks.filter((mark) => mark.subscriptionId === first)).toHaveLength(1);
            expect(end.marks[0]?.liftedBy).toBe(STAFF_ID);
        });
    });
});

/** Adds a payer over a new version of the agreement, born `ageMs` after the first one. */
async function addPayer(
    tx: DrizzleClient,
    input: {
        readonly agreement: Awaited<ReturnType<typeof seedAgreement>>;
        readonly versionNumber: number;
        readonly status: 'ABANDONED' | 'CANCELLED';
        readonly ageMs: number;
    }
) {
    const [first] = await tx
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.id, input.agreement.versionId));
    if (!first) throw new Error('Expected the first version');
    const versionId = crypto.randomUUID();
    await tx.insert(agreementVersions).values({
        ...first,
        id: versionId,
        versionNumber: input.versionNumber,
        status: input.status === 'ABANDONED' ? 'WITHDRAWN' : 'ENDED',
        activatedAt: input.status === 'ABANDONED' ? null : now,
        closedAt: now
    });
    const id = crypto.randomUUID();
    await tx.insert(subscriptions).values({
        id,
        userId: input.agreement.userId,
        class: 'ACUERDO',
        agreementVersionId: versionId,
        paymentMethod: 'CARD',
        status: input.status,
        createdAt: new Date(now.getTime() + input.ageMs)
    });
    return id;
}

describe('which payer the children are realigned to (A4.16)', () => {
    it('takes the live payer over a newer one that already ended', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            const f = await seedAgreement({ tx, lines: [{ vertical: 'venue' }] });
            await addPayer(tx, {
                agreement: f,
                versionNumber: 2,
                status: 'ABANDONED',
                ageMs: 1000
            });
            const childId = f.childIds[0] as string;
            await driftChild({ tx, childId, status: 'SUSPENDED' });

            const { result } = await realign(tx, f.agreementId);

            expect(result.realigned).toEqual([{ childId, from: 'SUSPENDED', to: 'ACTIVE' }]);
        });
    });

    it('takes the most recent payer when every payer ended', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedStaff(tx);
            await seedSystemUser(tx);
            const f = await seedAgreement({
                tx,
                state: 'CANCELLED',
                lines: [{ vertical: 'venue' }]
            });
            const newest = await addPayer(tx, {
                agreement: f,
                versionNumber: 2,
                status: 'CANCELLED',
                ageMs: 1000
            });
            const childId = f.childIds[0] as string;
            await tx
                .update(subscriptions)
                .set({ status: 'ACTIVE', payerSubscriptionId: newest })
                .where(eq(subscriptions.id, childId));

            const { result } = await realign(tx, f.agreementId);

            expect(result.realigned).toEqual([{ childId, from: 'ACTIVE', to: 'CANCELLED' }]);
        });
    });
});

describe('concurrent and unknown agreements (A4.16)', () => {
    /** Commits an agreement with two drifted children and one open mark. */
    async function commitDrifted() {
        const db = getServiceTestDb();
        await seedStaff(db);
        const f = await db.transaction((tx) =>
            seedAgreement({ tx, lines: [{ vertical: 'venue' }, { vertical: 'experience' }] })
        );
        for (const childId of f.childIds)
            await driftChild({ tx: db, childId, status: 'SUSPENDED' });
        await db.transaction((tx) => openMismatch(tx, f.childIds[0] as string));
        return f;
    }

    async function retire(f: Awaited<ReturnType<typeof commitDrifted>>) {
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(inArray(subscriptions.id, [f.payerId, ...f.childIds]));
    }

    const act = (agreementId: string) => realignAgreementChildren({ actor, agreementId, now });

    it('two simultaneous realigns write each child once and lift the mark once', async () => {
        const f = await commitDrifted();
        try {
            // Both reach the agreement row while a third session holds it, so they truly overlap.
            let acts: Promise<Awaited<ReturnType<typeof act>>[]> | undefined;
            await getServiceTestDb().transaction(async (tx) => {
                await lockAgreementScope({ tx, agreementId: f.agreementId });
                acts = Promise.all([act(f.agreementId), act(f.agreementId)]);
                await waitForBlockedBackends(2);
            });
            const results = (await acts) ?? [];

            expect(results.map(({ realigned }) => realigned.length).sort()).toEqual([0, 2]);
            for (const childId of f.childIds)
                expect(await childRow(getServiceTestDb(), childId)).toMatchObject({
                    status: 'ACTIVE'
                });
            const marks = await getServiceTestDb()
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, f.childIds[0] as string));
            expect(marks).toHaveLength(1);
            expect(marks[0]).toMatchObject({ liftedBy: STAFF_ID, version: 2 });
        } finally {
            await retire(f);
        }
    });

    it('answers a typed 404 for an unknown agreement', async () => {
        await expect(act(crypto.randomUUID())).rejects.toMatchObject({
            name: 'ServiceError',
            code: 'NOT_FOUND',
            message: 'Agreement does not exist'
        });
    });
});
