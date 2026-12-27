// HOS-3602 (A2.63): each filter of checks (b) and (e), and a failed mark that stops nothing else.
import { eq, findLiveAgreementAddonTargets, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as marks from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service';
import { driftChild, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';
import { seedPrincipal } from './support/addon-orphan-fixtures.ts';
import { check, seedAddon, seedVipPrincipal } from './support/agreement-consistency-fixtures.ts';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

const NOTHING = { addon: [], vip: [] };

/** Rejects the mark of one subscription and opens every other one. */
function failMarkOf(subscriptionId: string | undefined): void {
    const open = marks.openReconciliationMark;
    vi.spyOn(marks, 'openReconciliationMark').mockImplementation(async (...args) => {
        const { subject } = args[0];
        if (subject.kind === 'SUBSCRIPTION' && subject.subscriptionId === subscriptionId)
            throw new Error('mark down');
        return open(...args);
    });
}

describe('findLiveAgreementAddonTargets reads only customers with a live agreement child', () => {
    it('leaves out a customer without one while another customer has it', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const f = await seedAgreement({ tx });
            await seedAddon(tx, { ownerId: f.userId, targetId: f.childIds[0] });
            const ended = await seedAgreement({ tx, state: 'CANCELLED' });
            await seedAddon(tx, { ownerId: ended.userId, targetId: ended.childIds[0] });
            const ordinary = await seedAgreement({ tx, state: 'CANCELLED' });
            const { subscriptionId } = await seedPrincipal(tx, {
                userId: ordinary.userId,
                vertical: 'venue',
                status: 'ACTIVE'
            });
            await seedAddon(tx, { ownerId: ordinary.userId, targetId: subscriptionId });

            // Act
            const owners = (await findLiveAgreementAddonTargets({ db: tx })).map(
                (target) => target.ownerId
            );

            // Assert: neither an ended child nor an ordinary subscription counts as one.
            expect(owners).toContain(f.userId);
            expect(owners).not.toContain(ended.userId);
            expect(owners).not.toContain(ordinary.userId);
        });
    });
});

describe('check (b) filters', () => {
    it('counts an add-on still pending its authorization', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            await seedAddon(tx, {
                ownerId: f.userId,
                targetId: f.childIds[0],
                status: 'PENDING_AUTHORIZATION'
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual({ addon: f.childIds, vip: [] });
        });
    });

    it('never marks an ordinary subscription of an agreement customer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            const { subscriptionId } = await seedPrincipal(tx, {
                userId: f.userId,
                vertical: 'partner',
                status: 'ACTIVE'
            });
            await seedAddon(tx, { ownerId: f.userId, targetId: subscriptionId });
            expect(await check({ db: tx, of: [subscriptionId, ...f.childIds] })).toEqual(NOTHING);
        });
    });

    it('never marks an ended child whose sibling is alive', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                lines: [{ vertical: 'venue' }, { vertical: 'partner' }]
            });
            const ended = f.childIds[1] ?? '';
            await driftChild({ tx, childId: ended, status: 'CANCELLED' });
            await seedAddon(tx, { ownerId: f.userId, targetId: ended });
            expect(await check({ db: tx, of: f.childIds })).toEqual(NOTHING);
        });
    });

    it('never marks the child another customer has in the vertical of the add-on', async () => {
        await withServiceTestTransaction(async (tx) => {
            const other = await seedAgreement({ tx, lines: [{ vertical: 'partner' }] });
            const f = await seedAgreement({ tx });
            const { subscriptionId } = await seedPrincipal(tx, {
                userId: f.userId,
                vertical: 'partner',
                status: 'ACTIVE'
            });
            await seedAddon(tx, { ownerId: f.userId, targetId: subscriptionId });
            expect(await check({ db: tx, of: other.childIds })).toEqual(NOTHING);
        });
    });

    it('a mark that fails is reported and the other children are still marked', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                lines: [{ vertical: 'venue' }, { vertical: 'partner' }, { vertical: 'tourist' }]
            });
            for (const targetId of f.childIds) await seedAddon(tx, { ownerId: f.userId, targetId });
            const [first, ...rest] = f.childIds;
            failMarkOf(first);
            expect(await check({ db: tx, of: f.childIds })).toEqual({
                addon: [...rest].sort(),
                vip: [],
                failed: [first]
            });
        });
    });
});

describe('check (e) filters', () => {
    const tourist = [{ vertical: 'tourist' }] as const;

    it('a customer without an agreement, while another one has the tourist child', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedAgreement({ tx, lines: tourist });
            const other = await seedAgreement({ tx, state: 'CANCELLED' });
            const { subscriptionId } = await seedVipPrincipal(tx, {
                userId: other.userId,
                vertical: 'accommodation'
            });
            expect(await check({ db: tx, of: [subscriptionId] })).toEqual(NOTHING);
        });
    });

    it('an ordinary tourist subscription is not an agreement child', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            await seedPrincipal(tx, { userId: f.userId, vertical: 'tourist', status: 'ACTIVE' });
            const { subscriptionId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation'
            });
            expect(await check({ db: tx, of: [subscriptionId] })).toEqual(NOTHING);
        });
    });

    it('a tourist child that already ended', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, lines: tourist });
            await driftChild({ tx, childId: f.childIds[0] ?? '', status: 'CANCELLED' });
            const { subscriptionId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation'
            });
            expect(await check({ db: tx, of: [subscriptionId] })).toEqual(NOTHING);
        });
    });

    it('a sibling child whose private plan inherits Tourist VIP is not a duplicate', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                lines: [...tourist, { vertical: 'venue', inheritsTouristVip: true }]
            });
            expect(await check({ db: tx, of: f.childIds })).toEqual(NOTHING);
        });
    });

    it('a complement whose plan version inherits Tourist VIP is not a principal', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, lines: tourist });
            const { subscriptionId } = await seedVipPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation'
            });
            await tx
                .update(subscriptions)
                .set({ class: 'COMPLEMENTO' })
                .where(eq(subscriptions.id, subscriptionId));
            expect(await check({ db: tx, of: [subscriptionId] })).toEqual(NOTHING);
        });
    });

    it('a mark that fails is reported and the other principals are still marked', async () => {
        await withServiceTestTransaction(async (tx) => {
            const ids: string[] = [];
            for (let index = 0; index < 3; index += 1) {
                const f = await seedAgreement({ tx, lines: tourist });
                const { subscriptionId } = await seedVipPrincipal(tx, {
                    userId: f.userId,
                    vertical: 'accommodation'
                });
                ids.push(subscriptionId);
            }
            const [first, ...rest] = ids;
            failMarkOf(first);
            expect(await check({ db: tx, of: ids })).toEqual({
                addon: [],
                vip: [...rest].sort(),
                failed: [first]
            });
        });
    });
});
