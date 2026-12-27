/**
 * HOS-2184: a listing owned by a sandbox (demo) account never reaches
 * `PUBLISHED`. `setPublicationStatus` is the only writer of
 * `publication_status` (guarded by `listing-publication-single-writer.guard`),
 * so this is the backstop every path into PUBLISHED (owner publish, coverage
 * restoration, moderation lift, admin) goes through.
 */
import type { Accommodation, Experience, Venue } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import {
    type ListingVertical,
    listingPublicationModel,
    SANDBOX_OWNER_PUBLICATION_REFUSED
} from '../../src/models/listing/listing-publication.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dbLogger } from '../../src/utils/logger.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());
afterEach(() => {
    vi.restoreAllMocks();
});

async function makeDraft(args: {
    readonly tx: DrizzleClient;
    readonly vertical: ListingVertical;
    readonly ownerId: string;
    readonly destinationId: string;
}) {
    const base = {
        name: 'Sandbox publication test',
        slug: `sandbox-publication-${crypto.randomUUID()}`,
        summary: 'Summary',
        description: 'Description',
        ownerId: args.ownerId,
        destinationId: args.destinationId,
        publicationStatus: PublicationStatusEnum.DRAFT
    };
    if (args.vertical === 'accommodation')
        return new AccommodationModel().create(
            { ...base, type: 'CABIN' } as Partial<Accommodation>,
            args.tx
        );
    if (args.vertical === 'venue')
        return new VenueModel().create(
            { ...base, type: 'RESTAURANT', businessLines: ['food'] } as Partial<Venue>,
            args.tx
        );
    return new ExperienceModel().create(
        { ...base, type: 'EXCURSION' } as Partial<Experience>,
        args.tx
    );
}

async function seedOwner(args: {
    readonly tx: DrizzleClient;
    readonly isSandboxAccount: boolean;
}): Promise<{ readonly ownerId: string; readonly destinationId: string }> {
    const user = { ...testData.user(), isSandboxAccount: args.isSandboxAccount };
    const destination = testData.destination();
    await args.tx.insert(users).values(user);
    await args.tx.insert(destinations).values(destination);
    return { ownerId: user.id, destinationId: destination.id };
}

describe.each([
    'accommodation',
    'venue',
    'experience'
] as const)('setPublicationStatus and a sandbox owner: %s', (vertical) => {
    it('refuses to move a sandbox-owned listing into PUBLISHED', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const warn = vi.spyOn(dbLogger, 'warn');
            const { ownerId, destinationId } = await seedOwner({ tx, isSandboxAccount: true });
            const listing = await makeDraft({ tx, vertical, ownerId, destinationId });

            // Act
            const changed = await listingPublicationModel.setPublicationStatus({
                tx,
                vertical,
                listingId: listing.id,
                from: PublicationStatusEnum.DRAFT,
                to: PublicationStatusEnum.PUBLISHED,
                inactiveSince: new Date('2026-12-01T12:00:00.000Z'),
                actorId: ownerId
            });

            // Assert
            expect(changed).toBe(false);
            const after = await listingPublicationModel.readListing({
                tx,
                vertical,
                listingId: listing.id
            });
            expect(after?.publicationStatus).toBe(PublicationStatusEnum.DRAFT);
            expect(
                await listingPublicationModel.countPublished({
                    tx,
                    vertical,
                    ownerId,
                    families: 'SINGLE'
                })
            ).toBe(0);
            expect(warn).toHaveBeenCalledWith(
                expect.objectContaining({
                    vertical,
                    listingId: listing.id,
                    reason: SANDBOX_OWNER_PUBLICATION_REFUSED
                }),
                expect.stringContaining('sandbox account')
            );
        });
    });

    it('still lets a sandbox-owned listing move to a non-public state', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { ownerId, destinationId } = await seedOwner({ tx, isSandboxAccount: true });
            const listing = await makeDraft({ tx, vertical, ownerId, destinationId });

            // Act
            const changed = await listingPublicationModel.setPublicationStatus({
                tx,
                vertical,
                listingId: listing.id,
                from: PublicationStatusEnum.DRAFT,
                to: PublicationStatusEnum.ARCHIVED,
                actorId: ownerId
            });

            // Assert
            expect(changed).toBe(true);
        });
    });

    it('does NOT log a regular owner lost race as a sandbox refusal', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: the row is DRAFT but the caller claims it is ARCHIVED.
            const warn = vi.spyOn(dbLogger, 'warn');
            const { ownerId, destinationId } = await seedOwner({ tx, isSandboxAccount: false });
            const listing = await makeDraft({ tx, vertical, ownerId, destinationId });

            // Act
            const changed = await listingPublicationModel.setPublicationStatus({
                tx,
                vertical,
                listingId: listing.id,
                from: PublicationStatusEnum.ARCHIVED,
                to: PublicationStatusEnum.PUBLISHED,
                actorId: ownerId
            });

            // Assert
            expect(changed).toBe(false);
            expect(warn).not.toHaveBeenCalledWith(
                expect.objectContaining({ reason: SANDBOX_OWNER_PUBLICATION_REFUSED }),
                expect.anything()
            );
        });
    });

    it('publishes a listing whose owner is not a sandbox account', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const { ownerId, destinationId } = await seedOwner({ tx, isSandboxAccount: false });
            const listing = await makeDraft({ tx, vertical, ownerId, destinationId });

            // Act
            const changed = await listingPublicationModel.setPublicationStatus({
                tx,
                vertical,
                listingId: listing.id,
                from: PublicationStatusEnum.DRAFT,
                to: PublicationStatusEnum.PUBLISHED,
                inactiveSince: new Date('2026-12-01T12:00:00.000Z'),
                actorId: ownerId
            });

            // Assert
            expect(changed).toBe(true);
            expect(
                await listingPublicationModel.countPublished({
                    tx,
                    vertical,
                    ownerId,
                    families: 'SINGLE'
                })
            ).toBe(1);
        });
    });
});
