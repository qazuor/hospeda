import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { ExperienceDepartureModel } from '../../src/models/experience/experience-departure.model.ts';
import { destinations, experienceDepartures, experiences, users } from '../../src/schemas/index.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

it('counts only live future slots, publishes eligible rows in order, and cascades a hard delete', async () => {
    await withTestTransaction(async (tx) => {
        const [owner] = await tx.insert(users).values(testData.user()).returning();
        const [destination] = await tx
            .insert(destinations)
            .values(testData.destination({ ownerId: owner!.id }))
            .returning();
        const [listing] = await tx
            .insert(experiences)
            .values({
                name: 'Outing',
                slug: randomUUID(),
                summary: 'Summary',
                description: 'Description',
                type: 'EXCURSION',
                ownerId: owner!.id,
                destinationId: destination!.id,
                publicationStatus: 'PUBLISHED',
                inactiveSince: new Date('2029-01-01T00:00:00Z'),
                deadlinesVersion: 1
            })
            .returning();
        const experienceId = listing!.id;
        const at = (day: number) => new Date(Date.UTC(2030, 0, day));
        await tx.insert(experienceDepartures).values([
            { experienceId, startsAt: at(5), status: 'FULL' },
            { experienceId, startsAt: at(4) },
            { experienceId, startsAt: at(3), deletedAt: at(1) },
            { experienceId, startsAt: at(2), status: 'CANCELLED' },
            { experienceId, startsAt: at(1) }
        ]);
        const model = new ExperienceDepartureModel();
        const scope = { ownerId: owner!.id, now: at(1), tx };
        expect(await model.countForOwner(scope)).toBe(2);
        expect(
            (await model.listUpcoming({ ...scope, experienceId, limit: null })).map(
                ({ status }) => status
            )
        ).toEqual(['SCHEDULED', 'FULL']);
        expect(
            (await model.listUpcoming({ ...scope, experienceId, limit: 1 })).map(
                ({ startsAt }) => startsAt
            )
        ).toEqual([at(4)]);
        await tx.delete(experiences).where(eq(experiences.id, experienceId));
        expect(
            await tx
                .select()
                .from(experienceDepartures)
                .where(eq(experienceDepartures.experienceId, experienceId))
        ).toEqual([]);
    });
});
