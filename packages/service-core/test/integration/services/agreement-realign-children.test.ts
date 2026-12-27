/** HOS-3387 (AC-6.12, AC-6.14): staff realigns an agreement's drifted children to its payer. */
import { type DrizzleClient, eq, subscriptions, users } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { realignAgreementChildren } from '../../../src/services/billing/agreement/realign-agreement-children.service.ts';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.ts';
import { driftChild, agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';
import { readAgreementEnd, seedSystemUser } from './support/agreement-end-fixtures.ts';

afterAll(closeServiceTestPool);

const STAFF_ID = '22222222-2222-4222-8222-222222222222';
const actor = { id: STAFF_ID, roles: [], permissions: [] };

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
