// HOS-3602 (A2.63): the consistency check marks an add-on that targets a child (b) and a
// Tourist VIP the D26/D18 race left duplicated (e). Read-only: neither cancels nor writes rows.
import { addonInstances, eq, subscriptions } from '@repo/db';
import { registerCaptureHook, unregisterCaptureHook } from '@repo/logger';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';
import { seedOrphanInstance } from './support/addon-orphan-fixtures.ts';
import { check, marksOf, seedVipPrincipal } from './support/agreement-consistency-fixtures.ts';

afterAll(closeServiceTestPool);
afterEach(() => {
    unregisterCaptureHook();
    capture.mockClear();
});

const capture = vi.fn();

describe('check (b): an add-on targeting a child (AC-6.17)', () => {
    it('marks a VERTICAL_SUBSCRIPTION add-on on a child, and leaves it untouched', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            const childId = f.childIds[0] ?? '';
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                status: 'ACTIVE',
                targetId: childId
            });
            registerCaptureHook(capture);
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [childId], vip: [] });
            expect(
                (await marksOf(tx, f.childIds)).map((mark) => [mark.subscriptionId, mark.reason])
            ).toEqual([[childId, 'ADDON_SOBRE_HIJA_DE_ACUERDO']]);
            // Nothing is cancelled: the add-on instance stays live.
            const [instance] = await tx
                .select({ status: addonInstances.status })
                .from(addonInstances)
                .where(eq(addonInstances.targetId, childId));
            expect(instance?.status).toBe('ACTIVE');
            const alerted = capture.mock.calls.map(
                ([payload]) => (payload as { childId?: string }).childId
            );
            expect(alerted).toContain(childId);
        });
    });

    it('ignores a USER-scope add-on of the same customer (AC-7.8)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'USER',
                compatibleVerticals: ['venue'],
                status: 'ACTIVE',
                targetId: null
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [], vip: [] });
        });
    });

    it('accumulates on the open mark across two runs', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            const childId = f.childIds[0] ?? '';
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                status: 'ACTIVE',
                targetId: childId
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [childId], vip: [] });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [childId], vip: [] });
            const marks = await marksOf(tx, [childId]);
            expect(marks).toHaveLength(1);
            expect(marks[0]?.liftedAt).toBeNull();
        });
    });

    it('marks an add-on anchored to an old title of the same vertical and customer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            const childId = f.childIds[0] ?? '';
            const { subscriptionId: oldTitleId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'venue',
                status: 'CANCELLED'
            });
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                status: 'ACTIVE',
                targetId: oldTitleId
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [childId], vip: [] });
            expect((await marksOf(tx, [childId])).map((mark) => mark.reason)).toEqual([
                'ADDON_SOBRE_HIJA_DE_ACUERDO'
            ]);
        });
    });

    it('ignores a non-live add-on instance (state filter)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            const childId = f.childIds[0] ?? '';
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                status: 'CANCELLED',
                targetId: childId
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [], vip: [] });
        });
    });

    it('ignores an add-on when no live child exists for its owner', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            const childId = f.childIds[0] ?? '';
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, childId));
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                status: 'ACTIVE',
                targetId: childId
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [], vip: [] });
        });
    });

    it('reports on dry run without writing a mark', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE' });
            const childId = f.childIds[0] ?? '';
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                status: 'ACTIVE',
                targetId: childId
            });
            expect(await check({ db: tx, of: f.childIds, dryRun: true })).toEqual({
                addon: [childId],
                vip: []
            });
            expect(await marksOf(tx, [childId])).toHaveLength(0);
        });
    });
});

describe('check (e): a Tourist VIP duplicated by a D26/D18 race (AC-6.18)', () => {
    it('marks the VIP-inheriting PRINCIPAL and writes nothing else', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            });
            const { subscriptionId: principalId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation'
            });
            registerCaptureHook(capture);
            expect(await check({ db: tx, of: [principalId] })).toEqual({
                addon: [],
                vip: [principalId]
            });
            expect(
                (await marksOf(tx, [principalId])).map((mark) => [mark.subscriptionId, mark.reason])
            ).toEqual([[principalId, 'VIP_TURISTA_DUPLICADO_POR_ACUERDO']]);
            expect(
                capture.mock.calls.map(
                    ([payload]) => (payload as { principalId?: string }).principalId
                )
            ).toContain(principalId);
            // The principal is untouched: still live.
            const [principal] = await tx
                .select({ status: subscriptions.status })
                .from(subscriptions)
                .where(eq(subscriptions.id, principalId));
            expect(principal?.status).toBe('ACTIVE');
        });
    });

    it('opens nothing without the VIP-inheriting PRINCIPAL', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: [], vip: [] });
        });
    });

    it('accumulates on the open mark across two runs', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            });
            const { subscriptionId: principalId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation'
            });
            expect(await check({ db: tx, of: [principalId] })).toEqual({
                addon: [],
                vip: [principalId]
            });
            expect(await check({ db: tx, of: [principalId] })).toEqual({
                addon: [],
                vip: [principalId]
            });
            const marks = await marksOf(tx, [principalId]);
            expect(marks).toHaveLength(1);
            expect(marks[0]?.liftedAt).toBeNull();
        });
    });

    it('reports on dry run without writing a mark', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            });
            const { subscriptionId: principalId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation'
            });
            expect(await check({ db: tx, of: [principalId], dryRun: true })).toEqual({
                addon: [],
                vip: [principalId]
            });
            expect(await marksOf(tx, [principalId])).toHaveLength(0);
        });
    });

    it('ignores a PRINCIPAL whose plan does not inherit Tourist VIP', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            });
            const { subscriptionId: principalId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation',
                inheritsTouristVip: false
            });
            expect(await check({ db: tx, of: [principalId] })).toEqual({ addon: [], vip: [] });
        });
    });

    it('ignores a customer whose live agreement child is not in tourist', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'venue' }]
            });
            const { subscriptionId: principalId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation'
            });
            expect(await check({ db: tx, of: [principalId] })).toEqual({ addon: [], vip: [] });
        });
    });

    it('ignores a non-live VIP-inheriting PRINCIPAL', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'tourist' }]
            });
            const { subscriptionId: principalId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation',
                status: 'CANCELLED'
            });
            expect(await check({ db: tx, of: [principalId] })).toEqual({ addon: [], vip: [] });
        });
    });
});
