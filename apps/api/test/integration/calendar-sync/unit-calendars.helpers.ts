/**
 * Fixtures of the calendars of a multi-unit listing (HOS-55).
 *
 * Two units with the same provider only fit once the indexes that predate the units are
 * gone, so a suite drops them and MUST put them back: the worker's database is shared with
 * the files that run after it. U14.9 drops them for real and removes this step.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    getDb,
    inArray,
    sql
} from '@repo/db';
import { PublicationStatusEnum } from '@repo/schemas';
import {
    dropLegacyUnitUniques,
    LEGACY_UNIT_UNIQUES
} from '../../../../../packages/db/test/integration/helpers/drop-legacy-unit-uniques';
import {
    createListing,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

/** A complex with the units "Coral" and "Ceibo". */
export interface SeededComplex {
    readonly accommodationId: string;
    readonly unitGroupId: string;
    readonly coral: string;
    readonly ceibo: string;
}

/** Listings seeded by this file, whose unit rows go away before the indexes come back. */
const seeded: string[] = [];

/** Vault key of the suite, used when the environment does not bring one. */
export function ensureVaultKey(): void {
    process.env.HOSPEDA_OAUTH_VAULT_MASTER_KEY ||= 'integration-vault-key-of-32-characters';
}

/**
 * Drops the indexes that forbid two units per provider.
 *
 * @returns A function that deletes the seeded calendars and occupancy and restores them.
 */
export async function allowSeveralUnits(): Promise<() => Promise<void>> {
    const db = getDb();
    const names = sql.join(
        LEGACY_UNIT_UNIQUES.map((name) => sql`${name}`),
        sql`, `
    );
    const { rows } = await db.execute<{ definition: string }>(
        sql`SELECT indexdef AS definition FROM pg_indexes WHERE indexname IN (${names})`
    );
    await dropLegacyUnitUniques({ db });
    return async () => {
        if (seeded.length > 0) {
            await db
                .delete(accommodationCalendarExport)
                .where(inArray(accommodationCalendarExport.accommodationId, seeded));
            await db
                .delete(accommodationCalendarSync)
                .where(inArray(accommodationCalendarSync.accommodationId, seeded));
            await db
                .delete(accommodationOccupancy)
                .where(inArray(accommodationOccupancy.accommodationId, seeded));
        }
        for (const { definition } of rows) await db.execute(sql.raw(definition));
    };
}

/** Seeds a common listing of an owner. */
export async function seedCommonListing({
    ownerId,
    name,
    status = PublicationStatusEnum.DRAFT
}: {
    readonly ownerId: string;
    readonly name?: string;
    readonly status?: PublicationStatusEnum;
}): Promise<string> {
    const accommodationId = await createListing({
        ownerId,
        destinationId: await createVerticalDestination(),
        status,
        complete: false
    });
    if (name) {
        await getDb()
            .update(accommodations)
            .set({ name })
            .where(eq(accommodations.id, accommodationId));
    }
    seeded.push(accommodationId);
    return accommodationId;
}

/** Seeds a complex with one group and the units "Coral" and "Ceibo". */
export async function seedComplex(input: {
    readonly ownerId: string;
    readonly name?: string;
}): Promise<SeededComplex> {
    const db = getDb();
    const accommodationId = await seedCommonListing(input);
    await db
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
        .where(eq(accommodations.id, accommodationId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId, name: 'Cabaña para 4' })
        .returning({ id: accommodationUnitGroups.id });
    if (!group) throw new Error('Unit group insert failed');
    const unitGroupId = group.id;
    const units = await db
        .insert(accommodationUnits)
        .values(['Coral', 'Ceibo'].map((unit) => ({ accommodationId, unitGroupId, name: unit })))
        .returning({ id: accommodationUnits.id, name: accommodationUnits.name });
    const idOf = (unitName: string): string => {
        const unit = units.find((candidate) => candidate.name === unitName);
        if (!unit) throw new Error(`Unit ${unitName} was not inserted`);
        return unit.id;
    };
    return { accommodationId, unitGroupId, coral: idOf('Coral'), ceibo: idOf('Ceibo') };
}
