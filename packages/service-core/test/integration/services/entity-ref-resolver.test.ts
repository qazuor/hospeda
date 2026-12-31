/**
 * HOS-4583: many entities named with one query per type, against the real database. Soft-deleted
 * rows come marked with their name, absent and purged ones as `missing`, and nothing requested
 * is left without an answer.
 */
import {
    accommodations,
    addonInstances,
    type DrizzleClient,
    destinations,
    eq,
    events,
    hostTrades,
    partners,
    payments,
    posts,
    receipts,
    schema,
    users,
    venues
} from '@repo/db';
import { type EntityRef, EntityRefSchema, EntityRefTypeSchema } from '@repo/schemas';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
    type EntityRefRequest,
    resolveEntityRefs
} from '../../../src/services/entity-ref/resolve-entity-refs.js';
import {
    closeServiceTestPool,
    getServiceTestDb,
    getServiceTestPool,
    seedAccommodation
} from './helpers.js';
import { seedComplement, seedOrphanProduct } from './support/addon-orphan-fixtures.js';
import { seedEveryEntityRefType } from './support/entity-ref-fixtures.js';
import { creditedPayment, manualPaymentWithCoverage } from './support/refund-fixtures.js';

afterAll(closeServiceTestPool);

class Rollback extends Error {}

/** Runs a test in a transaction that is rolled back, recording every query sent in it. */
async function inTransaction(
    run: (tx: DrizzleClient, queries: string[]) => Promise<void>
): Promise<void> {
    const queries: string[] = [];
    const db = drizzle({
        client: getServiceTestPool(),
        schema,
        logger: { logQuery: (query) => queries.push(query) }
    });
    await db
        .transaction(async (tx) => {
            await run(tx as unknown as DrizzleClient, queries);
            throw new Rollback();
        })
        .catch((error: unknown) => {
            if (!(error instanceof Rollback)) throw error;
        });
}

describe('resolveEntityRefs (HOS-4583)', () => {
    it('names one row of every type with one query each, whatever the number of ids', async () => {
        await inTransaction(async (tx, queries) => {
            const { credited, manual, ids } = await seedEveryEntityRefType(tx);
            const types = EntityRefTypeSchema.options;
            const refs: EntityRefRequest[] = types.flatMap((type) => [
                { type, id: ids[type] },
                { type, id: ids[type].toUpperCase() },
                { type, id: crypto.randomUUID() }
            ]);
            queries.length = 0;

            const resolved = await resolveEntityRefs({ refs, tx });

            expect(queries).toHaveLength(types.length);
            expect(resolved.refs).toHaveLength(types.length * 2);
            for (const ref of resolved.refs) EntityRefSchema.parse(ref);
            for (const [index, type] of types.entries()) {
                expect(resolved.refs[index * 2]).toMatchObject({
                    type,
                    id: ids[type],
                    status: 'ok'
                });
                expect(resolved.refs[index * 2 + 1]).toEqual({
                    type,
                    id: refs[index * 3 + 2]?.id,
                    name: null,
                    context: [],
                    status: 'missing'
                });
            }
            const named = (type: EntityRef['type']) => {
                const { name, context } = resolved.refFor({ type, id: ids[type] });
                return { name, context };
            };
            const text = (value: string) => ({ kind: 'text', value });
            const payer = { kind: 'person', name: 'Payment test', deleted: false };
            const paidAt = credited.payment.factAt.toISOString();
            expect(named('accommodation')).toEqual({
                name: 'Seed Accommodation',
                context: [
                    text('Seed Destination'),
                    { kind: 'person', name: 'Seed Owner', deleted: false }
                ]
            });
            expect(named('experience')).toEqual({
                name: 'Kayak de Prueba',
                context: [
                    text('Experience Destination'),
                    { kind: 'person', name: 'Experience Owner', deleted: false }
                ]
            });
            expect(named('venue')).toEqual({
                name: 'La Parrilla de Prueba',
                context: [{ kind: 'venueType', value: 'RESTAURANT' }, text('Venue Destination')]
            });
            expect(named('destination')).toEqual({
                name: 'Seed Destination',
                context: [text('Entre Rios')]
            });
            expect(named('event')).toEqual({
                name: 'Seed Event',
                context: [
                    { kind: 'date', at: '2026-12-05T15:00:00.000Z' },
                    text('Seed Event Venue')
                ]
            });
            expect(named('post')).toEqual({
                name: 'Seed Post',
                context: [
                    { kind: 'lifecycleState', value: 'ACTIVE' },
                    { kind: 'date', at: expect.any(String) }
                ]
            });
            expect(named('user')).toEqual({
                name: 'Seed Owner',
                context: [text(expect.stringContaining('@example.com') as unknown as string)]
            });
            expect(named('hostTrade')).toEqual({
                name: 'Plomería López',
                context: [text('Plomería, Gas'), text('Seed Destination')]
            });
            expect(named('partner')).toEqual({ name: 'Bodega Sur', context: [text('Bodega')] });
            expect(named('subscription')).toEqual({
                name: 'Payment test · Payment plan',
                context: [
                    text(credited.fixture.user.email),
                    { kind: 'vertical', value: 'accommodation' },
                    { kind: 'cycle', value: 'monthly' },
                    { kind: 'subscriptionStatus', value: 'ACTIVE' }
                ]
            });
            // Nothing renews it: it says so, and there is no subscription to open.
            expect(named('addonInstance')).toEqual({
                name: expect.stringMatching(/^Seed Owner · .+/),
                context: [
                    text(expect.stringContaining('@example.com') as unknown as string),
                    { kind: 'date', at: '2026-12-06T15:00:00.000Z' },
                    { kind: 'withoutSubscription' }
                ]
            });
            expect(resolved.refFor({ type: 'payment', id: ids.payment })).toMatchObject({
                name: { kind: 'payment', amountMinor: 12500, currency: 'ARS', paidAt },
                context: [
                    payer,
                    text(credited.fixture.user.email),
                    text('Payment plan'),
                    { kind: 'paymentMethod', value: 'CARD' }
                ],
                subscriptionId: ids.subscription
            });
            // Nothing recorded how much a manual payment without a receipt was: not zero.
            expect(resolved.refFor({ type: 'manualPayment', id: ids.manualPayment })).toMatchObject(
                {
                    name: { kind: 'payment', amountMinor: null, currency: null },
                    context: [
                        payer,
                        text(manual.fixture.user.email),
                        text('Payment plan'),
                        { kind: 'paymentMethod', value: 'MANUAL' }
                    ],
                    subscriptionId: manual.fixture.started.subscriptionId
                }
            );
            expect(named('refund')).toEqual({
                name: { kind: 'refund', amountMinor: 5000, currency: 'ARS' },
                context: [
                    payer,
                    text(credited.fixture.user.email),
                    text('Payment plan'),
                    { kind: 'paymentDate', at: paidAt },
                    { kind: 'refundStatus', value: 'REQUESTED' }
                ]
            });
            expect(named('plan')).toEqual({
                name: 'Plan de prueba',
                context: [{ kind: 'vertical', value: 'accommodation' }]
            });
        });
    });

    it('marks soft-deleted rows and keeps their name', async () => {
        await inTransaction(async (tx) => {
            const { ids } = await seedEveryEntityRefType(tx);
            const deletedAt = new Date();
            const tables = {
                accommodation: accommodations,
                venue: venues,
                destination: destinations,
                event: events,
                post: posts,
                user: users,
                hostTrade: hostTrades,
                partner: partners
            } as const;
            for (const [type, table] of Object.entries(tables))
                await tx
                    .update(table)
                    .set({ deletedAt })
                    .where(eq(table.id, ids[type as keyof typeof tables]));

            const { refs } = await resolveEntityRefs({
                refs: Object.keys(tables).map((type) => ({
                    type: type as keyof typeof tables,
                    id: ids[type as keyof typeof tables]
                })),
                tx
            });

            expect(refs.map((ref) => [ref.type, ref.status, ref.name])).toEqual([
                ['accommodation', 'deleted', 'Seed Accommodation'],
                ['venue', 'deleted', 'La Parrilla de Prueba'],
                ['destination', 'deleted', 'Seed Destination'],
                ['event', 'deleted', 'Seed Event'],
                ['post', 'deleted', 'Seed Post'],
                ['user', 'deleted', 'Seed Owner'],
                ['hostTrade', 'deleted', 'Plomería López'],
                ['partner', 'deleted', 'Bodega Sur']
            ]);
        });
    });

    it('answers missing for a purged listing, which keeps its row without a deletion date', async () => {
        await inTransaction(async (tx) => {
            const { accommodationId } = await seedAccommodation(tx, {
                publicationStatus: 'PURGED' as never
            });

            const { refs } = await resolveEntityRefs({
                refs: [{ type: 'accommodation', id: accommodationId }],
                tx
            });

            expect(refs[0]).toMatchObject({ status: 'missing', name: null });
        });
    });

    it('never shows the placeholders of a closed account', async () => {
        await inTransaction(async (tx) => {
            const { accommodationId, userId } = await seedAccommodation(tx);
            await tx
                .update(users)
                .set({
                    email: `deleted-${userId}@pseudonym.invalid`,
                    displayName: 'deleted-user',
                    deletedAt: new Date()
                })
                .where(eq(users.id, userId));

            const { refFor } = await resolveEntityRefs({
                refs: [
                    { type: 'user', id: userId },
                    { type: 'accommodation', id: accommodationId }
                ],
                tx
            });

            expect(refFor({ type: 'user', id: userId })).toEqual({
                type: 'user',
                id: userId,
                name: null,
                context: [],
                status: 'deleted'
            });
            expect(refFor({ type: 'accommodation', id: accommodationId }).context).toContainEqual({
                kind: 'person',
                name: null,
                deleted: true
            });
        });
    });

    it('names an add-on payment by its buyer and add-on, with no subscription to open', async () => {
        await inTransaction(async (tx) => {
            const { userId } = await seedAccommodation(tx);
            const { productId, versionId } = await seedOrphanProduct(tx, {
                scopeType: 'USER',
                compatibleVerticals: ['accommodation']
            });
            const { subscriptionId: complementId } = await seedComplement(tx, {
                userId,
                vertical: 'accommodation',
                status: 'ACTIVE',
                withLink: false
            });
            const [instance] = await tx
                .insert(addonInstances)
                .values({
                    productId,
                    addonVersionId: versionId,
                    ownerId: userId,
                    status: 'ACTIVE',
                    complementSubscriptionId: complementId
                })
                .returning();
            const [payment] = await tx
                .insert(payments)
                .values({
                    addonInstanceId: instance?.id,
                    amount: 900,
                    currency: 'ARS',
                    status: 'PENDING',
                    provider: 'MERCADO_PAGO',
                    providerFactId: `ref-${crypto.randomUUID()}`,
                    providerPaymentId: '987654',
                    factAt: new Date()
                })
                .returning();
            const paymentId = payment?.id as string;

            const { refFor } = await resolveEntityRefs({
                refs: [
                    { type: 'payment', id: paymentId },
                    { type: 'addonInstance', id: instance?.id as string },
                    { type: 'subscription', id: complementId }
                ],
                tx
            });

            const ref = refFor({ type: 'payment', id: paymentId });
            expect(ref).not.toHaveProperty('subscriptionId');
            expect(ref.context).toEqual([
                { kind: 'person', name: 'Seed Owner', deleted: false },
                { kind: 'text', value: expect.stringContaining('@example.com') },
                { kind: 'text', value: expect.any(String) },
                { kind: 'paymentMethod', value: 'CARD' },
                { kind: 'providerPaymentId', value: '987654' }
            ]);
            const addon = refFor({ type: 'addonInstance', id: instance?.id as string });
            expect(addon).toMatchObject({ status: 'ok', subscriptionId: complementId });
            expect(addon.context).not.toContainEqual({ kind: 'withoutSubscription' });
            expect(refFor({ type: 'subscription', id: complementId }).name).toMatch(
                /^Seed Owner · .+/
            );
        });
    });

    it('works without a transaction, and answers missing for a malformed id beside a good one', async () => {
        getServiceTestDb();
        const { fixture, payment } = await creditedPayment();
        const user = { type: 'user' as const, id: fixture.user.id };

        const { refs, refFor } = await resolveEntityRefs({
            refs: [
                { type: 'user', id: 'not-a-uuid' },
                user,
                user,
                { type: 'payment', id: payment.id }
            ]
        });

        expect(refs.map((ref) => ref.status)).toEqual(['missing', 'ok', 'ok']);
        expect(refFor(user).name).toBe('Payment test');
        expect(() => refFor({ type: 'post', id: fixture.user.id })).toThrow('was not requested');
    });

    it('rejects when a query fails: a failure is never told as missing', async () => {
        const failing = {
            select: () => {
                throw new Error('connection lost');
            }
        } as unknown as DrizzleClient;

        await expect(
            resolveEntityRefs({ refs: [{ type: 'user', id: crypto.randomUUID() }], tx: failing })
        ).rejects.toThrow('connection lost');
    });

    it('takes the amount of a manual payment from the first receipt that states it', async () => {
        await inTransaction(async (tx) => {
            const { manual } = await manualPaymentWithCoverage();
            const receipt = (receiptNumber: number, totalMinor: number | null) => ({
                manualPaymentId: manual.id,
                receiptNumber,
                payerName: 'Payer',
                payerEmail: 'payer@example.test',
                issuedAt: new Date(2027, 2, receiptNumber % 10),
                dataSnapshot: {
                    schemaVersion: 1 as const,
                    amounts:
                        totalMinor === null
                            ? null
                            : {
                                  currency: 'ARS',
                                  subtotalMinor: totalMinor,
                                  discounts: [],
                                  totalMinor,
                                  totalSource: 'CHARGED' as const
                              },
                    plan: null,
                    vertical: null,
                    cycle: null,
                    period: null
                }
            });
            await tx
                .insert(receipts)
                .values([
                    receipt(980_000_001, null),
                    receipt(980_000_002, 7700),
                    receipt(980_000_003, 1)
                ]);

            const { refs } = await resolveEntityRefs({
                refs: [{ type: 'manualPayment', id: manual.id }],
                tx
            });

            expect(refs[0]?.name).toMatchObject({ amountMinor: 7700, currency: 'ARS' });
        });
    });
});
