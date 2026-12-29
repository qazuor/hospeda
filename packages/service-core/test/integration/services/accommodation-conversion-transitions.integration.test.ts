/**
 * HOS-55 U13.5 — moving a conversion, against PostgreSQL: the state machine, who
 * may prepare, send, accept, decline and cancel. The concurrent moves are in the races file, the
 * plan and its hash in the fingerprint one; the actual `apply` belongs to a later work-unit.
 */
import { accommodationConversionSources, accommodationConversions, eq } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { conversionTransitionRefusal } from '../../../src/services/accommodation-conversion';
import {
    ALLOWED_TRANSITIONS,
    APPLY_REFUSED_STATUSES,
    applyAction,
    expectError,
    FORBIDDEN_TRANSITIONS,
    mergeInput,
    newService,
    ownerActor,
    planFor,
    reachStatus,
    seedDraftListings,
    seedStaff,
    setStatus,
    staffActor,
    storedHash
} from './accommodation-conversion.helpers';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';

afterAll(async () => {
    await closeServiceTestPool();
});

describe('accommodation conversion lifecycle', () => {
    it('walks the allowed transitions and records who accepted and when (AC-18.15)', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();

            const requested = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: mergeInput(targetId, [sourceId])
                },
                tx
            );
            expect(requested.conversion.status).toBe('REQUESTED');

            const prepared = await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: requested.conversion.id,
                    input: { plan: await planFor(tx, requested.conversion.id) }
                },
                tx
            );
            expect(prepared.status).toBe('PREPARED');
            expect(prepared.updatedById).toBe(adminId);
            expect(prepared.preparedById).toBe(adminId);
            expect(prepared.preparedAt).toBeInstanceOf(Date);

            const sent = await service.send(
                { actor: staffActor(adminId), conversionId: prepared.id },
                tx
            );
            expect(sent.status).toBe('SENT');

            const accepted = await service.accept(
                {
                    actor: ownerActor(ownerId),
                    conversionId: sent.id,
                    planHash: await storedHash(tx, sent.id)
                },
                tx
            );
            expect(accepted.status).toBe('ACCEPTED');
            expect(accepted.acceptedById).toBe(ownerId);
            expect(accepted.acceptedAt).toBeInstanceOf(Date);
            // B2: who prepared the plan survives the accept.
            expect(accepted.preparedById).toBe(adminId);
            expect(accepted.preparedAt).toBeInstanceOf(Date);
        });
    });

    it('declines a sent conversion and frees the listings', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();

            const conversion = await reachStatus(
                service,
                tx,
                { ownerId, targetId, sourceId },
                adminId,
                'SENT'
            );

            const declined = await service.decline(
                { actor: ownerActor(ownerId), conversionId: conversion.id },
                tx
            );
            expect(declined.status).toBe('DECLINED');

            const sources = await tx
                .select()
                .from(accommodationConversionSources)
                .where(eq(accommodationConversionSources.conversionId, conversion.id));
            expect(sources.every((s) => !s.isOpen)).toBe(true);
        });
    });

    it('cancelling frees the listings for another conversion', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const input = {
                actor: ownerActor(ownerId),
                input: mergeInput(targetId, [sourceId])
            };

            const first = await service.requestConversion(input, tx);
            await service.cancel(
                { actor: ownerActor(ownerId), conversionId: first.conversion.id },
                tx
            );

            const second = await service.requestConversion(input, tx);
            expect(second.alreadyExisted).toBe(false);
            expect(second.conversion.id).not.toBe(first.conversion.id);
        });
    });

    it('editing after accept returns to PREPARED and clears the acceptance', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();

            const conversion = await reachStatus(
                service,
                tx,
                { ownerId, targetId, sourceId },
                adminId,
                'SENT'
            );
            await service.accept(
                {
                    actor: ownerActor(ownerId),
                    conversionId: conversion.id,
                    planHash: await storedHash(tx, conversion.id)
                },
                tx
            );

            const edited = await service.savePlan(
                {
                    actor: staffActor(adminId),
                    conversionId: conversion.id,
                    input: { plan: await planFor(tx, conversion.id) }
                },
                tx
            );
            expect(edited.status).toBe('PREPARED');
            expect(edited.acceptedAt).toBeNull();
            expect(edited.acceptedById).toBeNull();
        });
    });

    it('refuses a stale accept (planHash mismatch) with CONVERSION_STALE', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();

            const conversion = await reachStatus(
                service,
                tx,
                { ownerId, targetId, sourceId },
                adminId,
                'SENT'
            );

            await expectError(
                service.accept(
                    { actor: ownerActor(ownerId), conversionId: conversion.id, planHash: 'other' },
                    tx
                ),
                ServiceErrorCode.CONVERSION_STALE
            );
        });
    });

    it('refuses each forbidden transition', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();

            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: mergeInput(targetId, [sourceId])
                },
                tx
            );
            for (const [action, from] of FORBIDDEN_TRANSITIONS) {
                await setStatus(tx, conversion.id, from);
                await expectError(
                    applyAction(
                        service,
                        action,
                        { ownerId, adminId, conversionId: conversion.id },
                        tx
                    ),
                    ServiceErrorCode.CONVERSION_STALE
                );
            }
        });
    });

    it.each(ALLOWED_TRANSITIONS)('allows %s from %s', async (action, from, to) => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();

            const current = await reachStatus(
                service,
                tx,
                { ownerId, targetId, sourceId },
                adminId,
                from
            );
            const result = await applyAction(
                service,
                action,
                { ownerId, adminId, conversionId: current.id },
                tx
            );
            expect(result.status).toBe(to);
        });
    });

    it('AC-18.2: applying before acceptance is refused with CONVERSION_NOT_ACCEPTED', () => {
        for (const status of APPLY_REFUSED_STATUSES) {
            expect(conversionTransitionRefusal('APPLY', status).code).toBe(
                ServiceErrorCode.CONVERSION_NOT_ACCEPTED
            );
        }
    });
});

describe('accommodation conversion permission and ownership', () => {
    it('refuses owner preparation and sending, and hides cancellation from strangers', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: mergeInput(targetId, [sourceId])
                },
                tx
            );
            await expectError(
                service.savePlan(
                    {
                        actor: ownerActor(ownerId),
                        conversionId: conversion.id,
                        input: { plan: {} }
                    },
                    tx
                ),
                ServiceErrorCode.FORBIDDEN
            );
            await expectError(
                service.send({ actor: ownerActor(ownerId), conversionId: conversion.id }, tx),
                ServiceErrorCode.FORBIDDEN
            );
            await expectError(
                service.cancel(
                    { actor: ownerActor(crypto.randomUUID()), conversionId: conversion.id },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
            const [current] = await tx
                .select()
                .from(accommodationConversions)
                .where(eq(accommodationConversions.id, conversion.id));
            expect(current?.status).toBe('REQUESTED');
            const sources = await tx
                .select()
                .from(accommodationConversionSources)
                .where(eq(accommodationConversionSources.conversionId, conversion.id));
            expect(sources).toHaveLength(2);
            expect(sources.every((source) => source.isOpen)).toBe(true);
        });
    });

    it('hides the conversion from a stranger preparing the plan', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: mergeInput(targetId, [sourceId])
                },
                tx
            );
            await expectError(
                service.savePlan(
                    {
                        actor: ownerActor(crypto.randomUUID()),
                        conversionId: conversion.id,
                        input: { plan: {} }
                    },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it('hides the conversion from a stranger sending it', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: mergeInput(targetId, [sourceId])
                },
                tx
            );
            await expectError(
                service.send(
                    { actor: ownerActor(crypto.randomUUID()), conversionId: conversion.id },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it("refuses a staff member (even with permission) to accept on the owner's behalf (404)", async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();
            const conversion = await reachStatus(
                service,
                tx,
                { ownerId, targetId, sourceId },
                adminId,
                'SENT'
            );
            await expectError(
                service.accept(
                    {
                        actor: staffActor(adminId),
                        conversionId: conversion.id,
                        planHash: await storedHash(tx, conversion.id)
                    },
                    tx
                ),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it("refuses a staff member to decline on the owner's behalf (404)", async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();
            const conversion = await reachStatus(
                service,
                tx,
                { ownerId, targetId, sourceId },
                adminId,
                'SENT'
            );
            await expectError(
                service.decline({ actor: staffActor(adminId), conversionId: conversion.id }, tx),
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    it('lets a permitted staff member cancel', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { ownerId, listingIds } = await seedDraftListings(tx, 2);
            const [targetId, sourceId] = listingIds as [string, string];
            const adminId = await seedStaff(tx);
            const service = newService();
            const { conversion } = await service.requestConversion(
                {
                    actor: ownerActor(ownerId),
                    input: mergeInput(targetId, [sourceId])
                },
                tx
            );
            const cancelled = await service.cancel(
                { actor: staffActor(adminId), conversionId: conversion.id },
                tx
            );
            expect(cancelled.status).toBe('CANCELLED');
        });
    });
});
