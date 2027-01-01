/** HOS-3329: conversion and the offer share one real transaction. */
import {
    CommercialProposalErasureModel,
    CommercialProposalModel,
    commercialProposals,
    eq,
    sql,
    users
} from '@repo/db';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import { buildProposalCatalog } from '../../../src/services/commercial-proposal/proposal-catalog.js';
import { beginProposalConversion } from '../../../src/services/commercial-proposal/proposal-conversion.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { seedProposal } from './commercial-proposal-list.fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { holdTransaction, waitForLockWaiters } from './support/agreement-lifecycle-fixtures.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import {
    cleanOffers,
    lineOf,
    offer,
    people,
    trackCustomer,
    written
} from './support/agreement-offer-harness.js';

afterEach(async () => {
    vi.restoreAllMocks();
    // The list suite shares this database and counts every proposal.
    await getServiceTestDb().execute(sql`TRUNCATE TABLE commercial_proposal CASCADE`);
    await cleanOffers();
});
afterAll(closeServiceTestPool);

async function fixture(
    seed: Parameters<typeof seedProposal>[2] = {
        versions: [{ validUntil: '2026-04-10' }],
        outcome: 'ACCEPTED'
    }
) {
    const { userId, actor: staff } = await people();
    const actor = {
        ...staff,
        permissions: [...staff.permissions, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
    };
    const { id } = await seedProposal(getServiceTestDb(), actor.id, seed);
    const request = {
        ...offerRequest({ userId, lines: [await lineOf(VerticalEnum.VENUE)] }),
        proposalId: id
    };
    return { userId, actor, id, request };
}

async function proposal(id: string) {
    const [row] = await getServiceTestDb()
        .select()
        .from(commercialProposals)
        .where(eq(commercialProposals.id, id));
    if (!row) throw new Error('Missing proposal fixture');
    return row;
}

describe('P5.3 atomic offer conversion', () => {
    it.each([
        [{ versions: [{ validUntil: null }] }, 'PROPOSAL_DRAFT_EXISTS'],
        [{ versions: [{ validUntil: '2026-04-10' }] }, 'PROPOSAL_EXPIRED'],
        [{ versions: [{ validUntil: '2026-04-10' }], outcome: 'REJECTED' }, 'PROPOSAL_NOT_ACCEPTED']
    ] as const)('rechecks conversion eligibility before writes (%s)', async (seed, reason) => {
        const f = await fixture(seed);
        await expect(
            offer(f.actor, f.request, undefined, { beginProposalConversion })
        ).rejects.toMatchObject({ reason });
        expect((await written(f.userId)).agreements).toEqual([]);
    });

    it('requires both permissions and the conversion port before writing', async () => {
        const f = await fixture();
        await expect(
            offer(
                { ...f.actor, permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] },
                f.request,
                undefined,
                { beginProposalConversion }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(offer(f.actor, f.request)).rejects.toMatchObject({
            code: 'CONFIGURATION_ERROR'
        });
        expect((await written(f.userId)).agreements).toEqual([]);
    });

    it('conversion protects an overdue proposal from later erasure', async () => {
        const f = await fixture();
        const result = await offer(f.actor, f.request, undefined, { beginProposalConversion });
        const erased = await getServiceTestDb().transaction((tx) =>
            new CommercialProposalErasureModel().eraseProposal({
                id: f.id,
                cutoff: new Date('2029-01-01'),
                now: new Date('2030-01-01'),
                tx
            })
        );
        expect(erased).toBe(false);
        expect(await proposal(f.id)).toMatchObject({
            erasedAt: null,
            agreementId: result.agreementId
        });
    });
    it('AC-6.4 stores the agreement, timestamp and actor; a repeat creates nothing', async () => {
        const f = await fixture();
        const result = await offer(f.actor, f.request, undefined, { beginProposalConversion });
        expect(await proposal(f.id)).toMatchObject({
            agreementId: result.agreementId,
            linkedUserId: f.userId,
            convertedAt: agreementFixtureNow,
            convertedBy: f.actor.id
        });
        await expect(
            offer(f.actor, f.request, undefined, { beginProposalConversion })
        ).rejects.toMatchObject({ reason: 'PROPOSAL_ALREADY_CONVERTED' });
        expect((await written(f.userId)).agreements).toHaveLength(1);
    });

    it('AC-6.5 no offer leaves the accepted proposal and customer untouched', async () => {
        const f = await fixture();
        const service = new CommercialProposalService(
            {},
            {
                clock: () => agreementFixtureNow,
                catalogReader: {
                    readPlanVersion: async () => null,
                    readPlanVersions: async () => [],
                    readCatalog: async () =>
                        buildProposalCatalog({ planVersions: [], addonVersions: [] })
                },
                labelResolver: {} as never,
                settingsReader: {} as never
            }
        );
        const before = await proposal(f.id);
        const preview = await service.getConversion({ actor: f.actor, id: f.id });
        expect(preview.error).toBeUndefined();
        expect(preview.data?.customer.linkedUserId).toBeNull();
        expect(await proposal(f.id)).toEqual(before);
        expect(await proposal(f.id)).toMatchObject({
            outcome: 'ACCEPTED',
            agreementId: null,
            linkedUserId: null
        });
        expect((await written(f.userId)).agreements).toEqual([]);
    });

    it.each([
        false,
        true
    ])('AC-6.7 new account and conversion commit together (rollback=%s)', async (fail) => {
        const f = await fixture();
        const userId = crypto.randomUUID();
        const email = `convert-${userId}@example.com`;
        const request = {
            ...f.request,
            customer: {
                kind: 'NEW' as const,
                email,
                name: 'New customer',
                customerAsked: true as const
            }
        };
        const attempt = offer(f.actor, request, undefined, {
            createCustomerAccount: async ({ tx }) => {
                await tx.insert(users).values({
                    id: userId,
                    email,
                    displayName: 'New customer',
                    lifecycleState: 'ACTIVE'
                });
                return { userId };
            },
            beginProposalConversion: async (input) => {
                const complete = await beginProposalConversion(input);
                return async (offered) => {
                    await complete(offered);
                    if (fail) throw new Error('Rollback after conversion');
                };
            }
        });
        if (fail) {
            await expect(attempt).rejects.toThrow('Rollback after conversion');
            expect(await proposal(f.id)).toMatchObject({
                agreementId: null,
                linkedUserId: null,
                outcome: 'ACCEPTED'
            });
            expect(
                await getServiceTestDb().select().from(users).where(eq(users.id, userId))
            ).toEqual([]);
            expect((await written(userId)).agreements).toEqual([]);
        } else {
            const result = await attempt;
            trackCustomer(userId);
            expect(await proposal(f.id)).toMatchObject({
                agreementId: result.agreementId,
                linkedUserId: userId
            });
            expect(
                await getServiceTestDb().select().from(users).where(eq(users.id, userId))
            ).toHaveLength(1);
            expect((await written(userId)).agreements).toHaveLength(1);
        }
    });

    it('two tabs serialize on the proposal even for different customers', async () => {
        const f = await fixture();
        const second = await people();
        const held = holdTransaction(async (tx) => {
            await tx
                .select()
                .from(commercialProposals)
                .where(eq(commercialProposals.id, f.id))
                .for('update');
        });
        await held.ready;
        const attempts = Promise.allSettled([
            offer(f.actor, f.request, undefined, { beginProposalConversion }),
            offer(
                f.actor,
                { ...f.request, customer: { kind: 'EXISTING', userId: second.userId } },
                undefined,
                { beginProposalConversion }
            )
        ]);
        try {
            await waitForLockWaiters(2);
        } finally {
            await held.release();
        }
        const results = await attempts;
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
            reason: { reason: 'PROPOSAL_ALREADY_CONVERTED' }
        });
        expect(
            (await written(f.userId)).agreements.length +
                (await written(second.userId)).agreements.length
        ).toBe(1);
    });

    it('two tabs creating the same new customer leave one account and name the conversion', async () => {
        const f = await fixture();
        const email = `tabs-${crypto.randomUUID()}@example.com`;
        const request = {
            ...f.request,
            customer: {
                kind: 'NEW' as const,
                email,
                name: 'New customer',
                customerAsked: true as const
            }
        };
        const attempt = () => {
            const userId = crypto.randomUUID();
            trackCustomer(userId);
            return offer(f.actor, request, undefined, {
                beginProposalConversion,
                createCustomerAccount: async ({ tx }) => {
                    await tx.insert(users).values({
                        id: userId,
                        email,
                        displayName: 'New customer',
                        lifecycleState: 'ACTIVE'
                    });
                    return { userId };
                }
            });
        };
        const held = holdTransaction(async (tx) => {
            await tx
                .select()
                .from(commercialProposals)
                .where(eq(commercialProposals.id, f.id))
                .for('update');
        });
        await held.ready;
        const attempts = Promise.allSettled([attempt(), attempt()]);
        try {
            await waitForLockWaiters(2);
        } finally {
            await held.release();
        }
        const results = await attempts;
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
            reason: { reason: 'PROPOSAL_ALREADY_CONVERTED' }
        });
        expect(
            await getServiceTestDb().select().from(users).where(eq(users.email, email))
        ).toHaveLength(1);
    });

    it('links the customer of the agreement over an account linked before', async () => {
        const f = await fixture();
        const before = await people();
        await getServiceTestDb()
            .update(commercialProposals)
            .set({ linkedUserId: before.userId })
            .where(eq(commercialProposals.id, f.id));
        await offer(f.actor, f.request, undefined, { beginProposalConversion });
        expect(await proposal(f.id)).toMatchObject({ linkedUserId: f.userId });
    });

    it('relinking the linked account does not deadlock with undoing the answer', async () => {
        const f = await fixture();
        await getServiceTestDb()
            .update(commercialProposals)
            .set({ linkedUserId: f.userId })
            .where(eq(commercialProposals.id, f.id));
        const service = new CommercialProposalService(
            {},
            {
                clock: () => agreementFixtureNow,
                catalogReader: {} as never,
                labelResolver: {} as never,
                settingsReader: {} as never
            }
        );
        // Hold the undo between its two writes of the proposal: the second one rechecks the
        // foreign key to the account, which the relink has locked by then.
        let release = (): void => undefined;
        let entered = (): void => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const ready = new Promise<void>((resolve) => {
            entered = resolve;
        });
        const touchActivity = CommercialProposalModel.prototype.touchActivity;
        vi.spyOn(CommercialProposalModel.prototype, 'touchActivity').mockImplementation(
            async function (this: CommercialProposalModel, input) {
                entered();
                await gate;
                return touchActivity.call(this, input);
            }
        );
        const undone = service.clearOutcome({ actor: f.actor, id: f.id });
        await ready;
        const linked = service.setLinkedUser({ actor: f.actor, id: f.id, userId: f.userId });
        try {
            await waitForLockWaiters();
        } finally {
            release();
        }
        expect((await undone).error).toBeUndefined();
        expect((await linked).error).toBeUndefined();
    });

    it('offer and manual account linking take users before proposals without a deadlock', async () => {
        const f = await fixture();
        const service = new CommercialProposalService(
            {},
            {
                catalogReader: {} as never,
                labelResolver: {} as never,
                settingsReader: {} as never
            }
        );
        const held = holdTransaction(async (tx) => {
            await tx
                .select({ id: users.id })
                .from(users)
                .where(eq(users.id, f.userId))
                .for('no key update');
        });
        await held.ready;
        const offered = Promise.allSettled([
            offer(f.actor, f.request, undefined, { beginProposalConversion })
        ]);
        let linked: Promise<PromiseSettledResult<unknown>[]> = Promise.resolve([]);
        try {
            await waitForLockWaiters();
            linked = Promise.allSettled([
                service.setLinkedUser({ actor: f.actor, id: f.id, userId: f.userId })
            ]);
            await waitForLockWaiters(2);
        } finally {
            await held.release();
        }
        const [offerResult] = await offered;
        if (offerResult?.status === 'rejected') throw offerResult.reason;
        expect(offerResult?.status).toBe('fulfilled');
        expect((await linked)[0]).toMatchObject({
            status: 'fulfilled',
            value: { error: { reason: 'PROPOSAL_ALREADY_CONVERTED' } }
        });
        expect((await written(f.userId)).agreements).toHaveLength(1);
    });

    it('an erasure holding the proposal lock wins without leaving an agreement', async () => {
        const f = await fixture();
        const held = holdTransaction(async (tx) => {
            await new CommercialProposalErasureModel().eraseProposal({
                id: f.id,
                cutoff: new Date('2029-01-01'),
                now: new Date('2030-01-01'),
                tx
            });
        });
        await held.ready;
        const attempt = offer(f.actor, f.request, undefined, { beginProposalConversion });
        const result = expect(attempt).rejects.toMatchObject({ reason: 'PROPOSAL_ERASED' });
        try {
            await waitForLockWaiters();
        } finally {
            await held.release();
        }
        await result;
        expect((await written(f.userId)).agreements).toEqual([]);
    });
});
