/**
 * HOS-2640: the `r_experience_destination` join table, its primary-mirroring trigger,
 * the 5-destination cap trigger, and the destination filter over the join table.
 * Needs the extras carril (`069-hos2640-experience-destination.constraints.sql`).
 */
import type { Experience } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { experienceDestinationModel } from '../../src/models/experience/experience-destination.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

async function makeDestinations(tx: DrizzleClient, n: number): Promise<string[]> {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
        const destination = testData.destination();
        await tx.insert(destinations).values(destination);
        ids.push(destination.id);
    }
    return ids;
}

async function makeExperience(tx: DrizzleClient, ownerId: string, destinationId: string) {
    return new ExperienceModel().create(
        {
            name: `Exp ${crypto.randomUUID()}`,
            slug: `exp-${crypto.randomUUID()}`,
            summary: 'summary',
            description: 'description',
            ownerId,
            destinationId,
            type: 'EXCURSION'
        } as Partial<Experience>,
        tx
    );
}

async function rows(tx: DrizzleClient, experienceId: string) {
    const result = await tx.execute(
        sql`SELECT destination_id, is_primary FROM r_experience_destination WHERE experience_id = ${experienceId} ORDER BY is_primary DESC, destination_id`
    );
    return result.rows as { destination_id: string; is_primary: boolean }[];
}

describe('HOS-2640 r_experience_destination', () => {
    it('mirrors the primary destination on insert', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);
            const [a] = await makeDestinations(tx, 1);
            const experience = await makeExperience(tx, owner.id, a!);

            expect(await rows(tx, experience.id)).toEqual([
                { destination_id: a, is_primary: true }
            ]);
        });
    });

    it('moves the primary when destination_id changes and promotes an existing additional one', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);
            const [a, b, c] = await makeDestinations(tx, 3);
            const experience = await makeExperience(tx, owner.id, a!);
            await experienceDestinationModel.replaceAdditional({
                experienceId: experience.id,
                destinationIds: [b!],
                tx
            });

            // Move the base to the already-additional destination b: promoted, a is dropped.
            await tx.execute(
                sql`UPDATE experiences SET destination_id = ${b} WHERE id = ${experience.id}`
            );
            expect(await rows(tx, experience.id)).toEqual([
                { destination_id: b, is_primary: true }
            ]);

            // Move to a brand new one.
            await tx.execute(
                sql`UPDATE experiences SET destination_id = ${c} WHERE id = ${experience.id}`
            );
            expect(await rows(tx, experience.id)).toEqual([
                { destination_id: c, is_primary: true }
            ]);
        });
    });

    it('replaces only the additional rows and never the primary', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);
            const [a, b, c, d] = await makeDestinations(tx, 4);
            const experience = await makeExperience(tx, owner.id, a!);

            await experienceDestinationModel.replaceAdditional({
                experienceId: experience.id,
                destinationIds: [b!, c!],
                tx
            });
            await experienceDestinationModel.replaceAdditional({
                experienceId: experience.id,
                destinationIds: [c!, d!],
                tx
            });
            const set = new Map(
                (await rows(tx, experience.id)).map((r) => [r.destination_id, r.is_primary])
            );
            expect([...set.keys()].sort()).toEqual([a!, c!, d!].sort());
            expect(set.get(a!)).toBe(true);

            await experienceDestinationModel.replaceAdditional({
                experienceId: experience.id,
                destinationIds: [],
                tx
            });
            expect(await rows(tx, experience.id)).toEqual([
                { destination_id: a, is_primary: true }
            ]);
        });
    });

    it('accepts 5 destinations in total and rejects the 6th (DB trigger backstop)', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);
            const ids = await makeDestinations(tx, 6);
            const experience = await makeExperience(tx, owner.id, ids[0]!);

            await experienceDestinationModel.replaceAdditional({
                experienceId: experience.id,
                destinationIds: ids.slice(1, 5),
                tx
            });
            expect(await rows(tx, experience.id)).toHaveLength(5);

            await tx.execute(sql`SAVEPOINT cap`);
            await expect(
                experienceDestinationModel.replaceAdditional({
                    experienceId: experience.id,
                    destinationIds: ids.slice(1, 6),
                    tx
                })
            ).rejects.toThrow();
            await tx.execute(sql`ROLLBACK TO SAVEPOINT cap`);
            expect(await rows(tx, experience.id)).toHaveLength(5);
        });
    });

    it('lets the primary move with a full set of 4 additional destinations', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);
            const ids = await makeDestinations(tx, 6);
            const experience = await makeExperience(tx, owner.id, ids[0]!);
            await experienceDestinationModel.replaceAdditional({
                experienceId: experience.id,
                destinationIds: ids.slice(1, 5),
                tx
            });

            await tx.execute(
                sql`UPDATE experiences SET destination_id = ${ids[5]} WHERE id = ${experience.id}`
            );

            const after = await rows(tx, experience.id);
            expect(after).toHaveLength(5);
            expect(after[0]).toEqual({ destination_id: ids[5], is_primary: true });
        });
    });

    it('lists an experience under every one of its destinations, primary and additional', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            await tx.insert(users).values(owner);
            const [a, b, c] = await makeDestinations(tx, 3);
            const experience = await makeExperience(tx, owner.id, a!);
            await experienceDestinationModel.replaceAdditional({
                experienceId: experience.id,
                destinationIds: [b!],
                tx
            });
            const model = new ExperienceModel();

            const inPrimary = await model.search({ destinationId: a! }, tx);
            const inAdditional = await model.search({ destinationId: b! }, tx);
            const inOther = await model.search({ destinationId: c! }, tx);

            expect(inPrimary.items.map((e) => e.id)).toContain(experience.id);
            expect(inAdditional.items.map((e) => e.id)).toContain(experience.id);
            expect(inOther.items.map((e) => e.id)).not.toContain(experience.id);
        });
    });
});
