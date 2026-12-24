/**
 * HOS-354 §6.5 against a real database: the result is stamped once, and a publication
 * made inside the owner's account counts as the owner's.
 */
import type { Venue } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { auditLogEntries } from '../../';
import { auditLogEntryModel } from '../../src/models/audit-log/auditLogEntry.model.ts';
import { listingPublicationModel } from '../../src/models/listing/listing-publication.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

describe('setStatusCodeQuiet', () => {
    it('stamps the result once and never rewrites it', async () => {
        await withTestTransaction(async (tx) => {
            const row = await auditLogEntryModel.createQuiet(
                {
                    logType: 'account',
                    eventType: 'account.write',
                    severity: 'info',
                    message: 'PATCH /x',
                    loggedAt: new Date()
                },
                tx
            );

            expect(
                await auditLogEntryModel.setStatusCodeQuiet({ id: row.id, statusCode: 200 }, tx)
            ).toBe(true);
            expect(
                await auditLogEntryModel.setStatusCodeQuiet({ id: row.id, statusCode: 500 }, tx)
            ).toBe(false);

            const [stored] = await tx
                .select()
                .from(auditLogEntries)
                .where(eq(auditLogEntries.id, row.id));
            expect(stored?.statusCode).toBe(200);
        });
    });
});

describe('a publication made by an operator inside the owner account', () => {
    it('counts as the owner publication and gives its instant', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            const operator = testData.user();
            const destination = testData.destination();
            await tx.insert(users).values([owner, operator]);
            await tx.insert(destinations).values(destination);
            const venue = await new VenueModel().create(
                {
                    name: 'Delegate publication',
                    slug: `delegate-publication-${crypto.randomUUID()}`,
                    summary: 'Summary',
                    description: 'Description',
                    ownerId: owner.id,
                    destinationId: destination.id,
                    publicationStatus: PublicationStatusEnum.PUBLISHED,
                    type: 'RESTAURANT',
                    businessLines: ['food']
                } as Partial<Venue>,
                tx
            );
            const occurredAt = new Date('2026-05-01T00:00:00.000Z');
            await listingPublicationModel.insertStatusChangedEvent({
                tx,
                vertical: 'venue',
                listingId: venue.id,
                from: PublicationStatusEnum.DRAFT,
                to: PublicationStatusEnum.PUBLISHED,
                actorType: 'delegate',
                actorId: operator.id,
                correlationId: crypto.randomUUID(),
                occurredAt
            });

            const instants = await listingPublicationModel.readPublicationInstants({
                tx,
                vertical: 'venue',
                listingIds: [venue.id]
            });
            const published = await listingPublicationModel.hasOwnerPublished({
                tx,
                userId: owner.id,
                vertical: 'venue'
            });

            expect(instants.get(venue.id)).toEqual(occurredAt);
            expect(published).toBe(true);
        });
    });
});
