/** HOS-3350 (A3.11): staff leaves a CARD agreement offered to a customer who has an account. */
import {
    agreementModel,
    agreements,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions,
    asc,
    emailOutbox,
    eq,
    inArray,
    platformSettings,
    sql,
    subscriptions,
    users
} from '@repo/db';
import { type AgreementCreateRequest, RoleEnum, VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createAgreementOffer } from '../../../src/services/billing/agreement/agreement-offer.service.js';
import { assertVerticalNotInAgreement } from '../../../src/services/billing/agreement/assert-vertical-not-in-agreement.js';
import {
    type AgreementFixtureState,
    agreementFixtureNow,
    seedAgreement
} from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementStaff,
    offerRequest,
    seedPrivatePlanVersion
} from './support/agreement-offer-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';

const customers: string[] = [];
const createCustomerAccount = vi.fn();
const ports = { clock: { now: () => agreementFixtureNow }, createCustomerAccount };

/** Closes what each case committed, so no other file of this worker reads a live agreement. */
afterEach(async () => {
    vi.restoreAllMocks();
    createCustomerAccount.mockReset();
    const ids = customers.splice(0);
    const db = getServiceTestDb();
    await db.delete(platformSettings).where(eq(platformSettings.key, 'billing.paidSignupsFreeze'));
    if (ids.length === 0) return;
    await db
        .update(subscriptions)
        .set({ status: 'CANCELLED', graceStartedAt: null, graceEndsAt: null, serviceEndsAt: null })
        .where(inArray(subscriptions.userId, ids));
    await db
        .update(agreements)
        .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: agreementFixtureNow })
        .where(inArray(agreements.customerUserId, ids));
});
afterAll(closeServiceTestPool);

/** A customer and the staff member who offers. */
async function people() {
    const db = getServiceTestDb();
    const { userId } = await seedCoverageUser(db);
    const { userId: staffId } = await seedCoverageUser(db);
    customers.push(userId);
    return { userId, actor: agreementStaff(staffId) };
}

async function lineOf(vertical: V) {
    return {
        vertical,
        planVersionId: await seedPrivatePlanVersion(getServiceTestDb(), { vertical })
    };
}

/** Everything the offer writes for a customer. */
async function written(userId: string) {
    const db = getServiceTestDb();
    const rows = await db
        .select()
        .from(agreements)
        .where(eq(agreements.customerUserId, userId))
        .orderBy(asc(agreements.id));
    const versions = await db
        .select({ version: agreementVersions })
        .from(agreementVersions)
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .where(eq(agreements.customerUserId, userId))
        .orderBy(asc(agreementVersions.id));
    return { agreements: rows, versions: versions.map(({ version }) => version) };
}

const offer = (
    actor: ReturnType<typeof agreementStaff>,
    request: AgreementCreateRequest,
    clock = ports.clock
) => createAgreementOffer({ actor, request }, { ...ports, clock });

describe('AC-1.1 the offer of a CARD agreement', () => {
    it('writes the agreement, its first version, three lines and two items in order', async () => {
        const { userId, actor } = await people();
        const db = getServiceTestDb();
        const partner = await seedPrivatePlanVersion(db, {
            vertical: 'partner',
            // AC-1.10: the plan only lists the other method, and nobody asks it.
            paymentMethods: ['MANUAL']
        });
        const lines = [
            await lineOf(V.VENUE),
            { vertical: V.PARTNER, planVersionId: partner },
            await lineOf(V.ACCOMMODATION)
        ];

        const result = await offer(
            actor,
            offerRequest({
                userId,
                lines,
                cycle: 'annual',
                amountMinor: 900_000,
                graceDays: 12,
                items: ['Photo session', 'Banner in the July newsletter'],
                internalNotes: 'Agreed by phone'
            })
        );

        const state = await written(userId);
        expect(state.agreements).toEqual([
            {
                id: result.agreementId,
                customerUserId: userId,
                tradeName: 'Costa Group',
                status: 'OFFERED',
                endReason: null,
                endedAt: null,
                internalNotes: 'Agreed by phone',
                createdBy: actor.id,
                createdAt: agreementFixtureNow,
                updatedAt: agreementFixtureNow
            }
        ]);
        expect(state.versions).toEqual([
            {
                id: result.versionId,
                agreementId: result.agreementId,
                versionNumber: 1,
                paymentMethod: 'CARD',
                amountMinor: 900_000,
                currency: 'ARS',
                cycle: 'annual',
                graceDays: 12,
                changeKind: 'INITIAL',
                status: 'OFFERED',
                activatedAt: null,
                closedAt: null,
                createdBy: actor.id,
                createdAt: agreementFixtureNow,
                updatedAt: agreementFixtureNow
            }
        ]);
        const storedLines = await db
            .select()
            .from(agreementVersionLines)
            .where(eq(agreementVersionLines.agreementVersionId, result.versionId));
        expect(
            storedLines
                .map(({ vertical, planVersionId }) => ({ vertical, planVersionId }))
                .sort((a, b) => a.vertical.localeCompare(b.vertical))
        ).toEqual([...lines].sort((a, b) => a.vertical.localeCompare(b.vertical)));
        const items = await db
            .select()
            .from(agreementVersionItems)
            .where(eq(agreementVersionItems.agreementVersionId, result.versionId))
            .orderBy(asc(agreementVersionItems.position));
        expect(items.map(({ position, text }) => [position, text])).toEqual([
            [1, 'Photo session'],
            [2, 'Banner in the July newsletter']
        ]);
        // CARD: no payer or child until the customer authorizes, and no mail at all.
        expect(
            await db.select().from(subscriptions).where(eq(subscriptions.userId, userId))
        ).toEqual([]);
        expect(
            await db.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId))
        ).toEqual([]);
    });

    it('is offered while new paid signups are frozen (D36)', async () => {
        const { userId, actor } = await people();
        await getServiceTestDb()
            .insert(platformSettings)
            .values({
                key: 'billing.paidSignupsFreeze',
                value: { frozen: true },
                updatedBy: actor.id
            });

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).resolves.toHaveProperty('agreementId');
    });

    it('decides by permission, never by role', async () => {
        const { userId, actor } = await people();
        const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)] });
        const refusal = { code: 'FORBIDDEN', reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' };

        await expect(offer(agreementStaff(actor.id, []), request)).rejects.toMatchObject(refusal);
        await expect(
            offer({ ...agreementStaff(actor.id, []), roles: [RoleEnum.SUPER_ADMIN] }, request)
        ).rejects.toMatchObject(refusal);
        await expect(offer({ ...actor, _isSystemActor: true }, request)).rejects.toMatchObject(
            refusal
        );
        expect((await written(userId)).agreements).toEqual([]);

        await expect(offer(actor, request)).resolves.toHaveProperty('versionId');
    });

    it('refuses a body without a payment method and writes nothing', async () => {
        const { userId, actor } = await people();
        const { paymentMethod: _method, ...request } = offerRequest({
            userId,
            lines: [await lineOf(V.VENUE)]
        });

        await expect(offer(actor, request as never)).rejects.toMatchObject({
            code: 'VALIDATION_ERROR'
        });
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('answers an internal error for the offers that other steps add', async () => {
        const { userId, actor } = await people();
        const lines = [await lineOf(V.VENUE)];

        await expect(
            offer(actor, offerRequest({ userId, lines, paymentMethod: 'MANUAL', graceDays: null }))
        ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
        await expect(
            offer(
                actor,
                offerRequest({
                    userId,
                    lines,
                    customer: {
                        kind: 'NEW',
                        email: 'new@example.test',
                        name: 'New Customer',
                        customerAsked: true
                    }
                })
            )
        ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
        expect(createCustomerAccount).not.toHaveBeenCalled();
        expect((await written(userId)).agreements).toEqual([]);
    });
});

describe('AC-1.4 and AC-8.7 another agreement of the customer', () => {
    it('refuses while one is offered, naming it, with the rows unchanged', async () => {
        const { userId, actor } = await people();
        const first = await offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }));
        const before = await written(userId);

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.PARTNER)] }))
        ).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_ALREADY_OFFERED',
            details: { existingAgreementId: first.agreementId }
        });
        expect(await written(userId)).toEqual(before);
    });

    it.each<AgreementFixtureState>([
        'ACTIVE',
        'GRACE',
        'SUSPENDED'
    ])('refuses while one is live with its payer in %s', async (state) => {
        const { userId, actor } = await people();
        const live = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, state, lines: [{ vertical: 'venue' }] })
        );
        const before = await written(userId);

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.PARTNER)] }))
        ).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_ALREADY_LIVE',
            details: { existingAgreementId: live.agreementId }
        });
        expect(await written(userId)).toEqual(before);
    });

    it.each([
        ['the same vertical', V.VENUE],
        ['another vertical', V.PARTNER]
    ])('accepts a CARD offer over %s when the live one is ending', async (_name, vertical) => {
        const { userId, actor } = await people();
        const ending = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, state: 'CANCEL_SCHEDULED', lines: [{ vertical: 'venue' }] })
        );
        const lines = [await lineOf(vertical)];

        const next = await offer(actor, offerRequest({ userId, lines }));

        const statuses = (await written(userId)).agreements.map(({ id, status }) => [id, status]);
        expect(new Map(statuses as [string, string][])).toEqual(
            new Map([
                [ending.agreementId, 'ACTIVE'],
                [next.agreementId, 'OFFERED']
            ])
        );
        // With both open, the offered one is the answer.
        await expect(offer(actor, offerRequest({ userId, lines }))).rejects.toMatchObject({
            reason: 'AGREEMENT_ALREADY_OFFERED',
            details: { existingAgreementId: next.agreementId }
        });
    });

    it('lets exactly one of two simultaneous offers through', async () => {
        const { userId, actor } = await people();
        const requests = [
            offerRequest({ userId, lines: [await lineOf(V.VENUE)] }),
            offerRequest({ userId, lines: [await lineOf(V.PARTNER)] })
        ];

        const results = await Promise.allSettled(requests.map((request) => offer(actor, request)));

        const won = results.filter((result) => result.status === 'fulfilled');
        const lost = results.filter((result) => result.status === 'rejected');
        expect(won).toHaveLength(1);
        expect(lost).toHaveLength(1);
        expect(lost[0]?.reason).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_ALREADY_OFFERED',
            details: { existingAgreementId: won[0]?.value.agreementId }
        });
        expect((await written(userId)).agreements).toHaveLength(1);
    });

    it('answers the same 409 when only the index saw the other offer', async () => {
        const { userId, actor } = await people();
        const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)] });
        const winnerId = crypto.randomUUID();
        let racing: Promise<unknown> = Promise.resolve();

        // A writer that skipped the customer lock: the offer cannot see it before it inserts.
        await getServiceTestDb().transaction(async (tx) => {
            await tx.insert(agreements).values({
                id: winnerId,
                customerUserId: userId,
                tradeName: 'Winner',
                status: 'OFFERED',
                createdBy: userId
            });
            racing = offer(actor, request).catch((error: unknown) => error);
            await waitForBlockedBackends(1);
        });

        expect(await racing).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_ALREADY_OFFERED',
            details: { existingAgreementId: winnerId }
        });
        expect((await written(userId)).agreements).toHaveLength(1);
    });
});

describe('AC-18.9 the account of the customer', () => {
    const UNAVAILABLE = { code: 'VALIDATION_ERROR', reason: 'AGREEMENT_CUSTOMER_UNAVAILABLE' };

    it.each([
        ['banned', { banned: true }],
        ['a system account', { isSystemAccount: true }],
        ['closed', { deletedAt: agreementFixtureNow }]
    ])('refuses an account that is %s', async (_name, patch) => {
        const { userId, actor } = await people();
        await getServiceTestDb().update(users).set(patch).where(eq(users.id, userId));

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).rejects.toMatchObject(UNAVAILABLE);
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('answers 404 for a customer that does not exist', async () => {
        const { actor } = await people();

        await expect(
            offer(
                actor,
                offerRequest({ userId: crypto.randomUUID(), lines: [await lineOf(V.VENUE)] })
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    /** Runs an offer against a holder of the account row, as the account removal is. */
    async function offerBehind(input: {
        readonly userId: string;
        readonly offered: () => Promise<unknown>;
        readonly patch?: Partial<typeof users.$inferInsert>;
        readonly afterWait?: () => void;
    }): Promise<unknown> {
        let racing: Promise<unknown> = Promise.resolve();
        await getServiceTestDb().transaction(async (tx) => {
            await tx.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
            racing = input.offered().catch((error: unknown) => error);
            await waitForBlockedBackends(1);
            if (input.patch)
                await tx.update(users).set(input.patch).where(eq(users.id, input.userId));
            input.afterWait?.();
        });
        return racing;
    }

    it('refuses an account closed while the offer waited for its lock', async () => {
        const { userId, actor } = await people();
        const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)] });

        const answer = await offerBehind({
            userId,
            offered: () => offer(actor, request),
            patch: { deletedAt: agreementFixtureNow }
        });

        expect(answer).toMatchObject(UNAVAILABLE);
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('measures a timed ban when the lock is granted, not before', async () => {
        const { userId, actor } = await people();
        const banExpires = new Date(agreementFixtureNow.getTime() + 60_000);
        await getServiceTestDb()
            .update(users)
            .set({ banned: true, banExpires })
            .where(eq(users.id, userId));
        const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)] });
        let now = agreementFixtureNow;

        const answer = await offerBehind({
            userId,
            offered: () => offer(actor, request, { now: () => now }),
            afterWait: () => {
                now = new Date(banExpires.getTime() + 1);
            }
        });

        expect(answer).toHaveProperty('agreementId');
    });
});

describe('a refused or failed offer leaves nothing', () => {
    it('refuses an amount below the provider floor', async () => {
        const { userId, actor } = await people();

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)], amountMinor: 1 }))
        ).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
        });
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('rolls back what it had inserted when a later write fails', async () => {
        const { userId, actor } = await people();
        const insertOffer = agreementModel.insertOffer.bind(agreementModel);
        vi.spyOn(agreementModel, 'insertOffer').mockImplementationOnce(async (input) => {
            await insertOffer(input);
            throw new Error('connection lost');
        });

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).rejects.toThrow('connection lost');
        expect(await written(userId)).toEqual({ agreements: [], versions: [] });
    });
});

describe('an ordinary subscription keeps its behaviour', () => {
    async function subscribed(vertical: V) {
        const context = await people();
        const db = getServiceTestDb();
        const plan = await seedCoveragePlanVersion(db, vertical);
        await seedCoverageSubscription(db, {
            userId: context.userId,
            vertical,
            planVersionId: plan.planVersionId,
            billingOptionId: plan.billingOptionId,
            status: 'ACTIVE'
        });
        const rows = () =>
            db.select().from(subscriptions).where(eq(subscriptions.userId, context.userId));
        return { ...context, rows };
    }

    it('is untouched by an offer over another vertical, which stays open to signups', async () => {
        const { userId, actor, rows } = await subscribed(V.EXPERIENCE);
        const before = await rows();

        await offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }));

        expect(await rows()).toEqual(before);
        // A CARD offer covers nothing yet: the customer may still buy that vertical.
        await expect(
            assertVerticalNotInAgreement({ userId, vertical: V.VENUE })
        ).resolves.toBeUndefined();
    });

    it('refuses an offer over its own vertical', async () => {
        const { userId, actor, rows } = await subscribed(V.VENUE);
        const [row] = await rows();

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            details: { blocking: [{ kind: 'SUBSCRIPTION', id: row?.id, vertical: 'venue' }] }
        });
        expect((await written(userId)).agreements).toEqual([]);
        expect(await rows()).toEqual([row]);
    });
});
