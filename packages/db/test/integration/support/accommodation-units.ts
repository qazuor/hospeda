/**
 * Fixtures shared by the multi-unit accommodation suites (HOS-55).
 */
import type { AccommodationFamily, AccommodationSearchInput, UnitNoun } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { AccommodationModel } from '../../../src/models/accommodation/accommodation.model.ts';
import {
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    destinations,
    users
} from '../../../src/schemas/index.ts';
import type { DrizzleClient } from '../../../src/types.ts';
import { testData } from '../helpers.ts';

/** Constraint or trigger a statement is expected to violate. */
export interface ExpectedViolation {
    /** SQLSTATE: 23514 check, 23505 unique, 23503 foreign key, P0001 trigger. */
    readonly code: string;
    /** Constraint name; omitted for triggers. */
    readonly constraint?: string;
}

/** The driver error behind a Drizzle query error. */
function driverError(error: unknown): { code?: string; constraint?: string; message?: string } {
    const cause = error instanceof Error && error.cause ? error.cause : error;
    return cause as { code?: string; constraint?: string; message?: string };
}

/**
 * Runs a statement in a savepoint and asserts it fails with EXACTLY the given
 * violation, so a test cannot pass because of an unrelated error.
 *
 * @returns The driver's message.
 */
export async function expectViolation({
    tx,
    run,
    code,
    constraint
}: ExpectedViolation & {
    readonly tx: DrizzleClient;
    readonly run: (sp: DrizzleClient) => Promise<unknown>;
}): Promise<string> {
    let caught: unknown;
    try {
        await tx.transaction(async (sp) => {
            await run(sp as unknown as DrizzleClient);
        });
    } catch (error) {
        caught = error;
    }
    expect(caught, 'the statement was accepted').toBeDefined();
    const error = driverError(caught);
    expect({ code: error.code, constraint: error.constraint }).toEqual({ code, constraint });
    return error.message ?? '';
}

/** Inserts an owner and a destination. */
export async function seedOwner({ db }: { readonly db: DrizzleClient }) {
    const [owner] = await db.insert(users).values(testData.user()).returning();
    if (!owner) throw new Error('Failed to insert owner');
    const [destination] = await db.insert(destinations).values(testData.destination()).returning();
    if (!destination) throw new Error('Failed to insert destination');
    return { ownerId: owner.id, destinationId: destination.id };
}

/** Owner and destination a listing hangs from. */
export type SeededOwner = Awaited<ReturnType<typeof seedOwner>>;

/** The columns every listing needs, none of them of HOS-55. */
export function listingValues({ ownerId, destinationId }: SeededOwner) {
    return {
        publicationStatus: PublicationStatusEnum.DRAFT,
        inactiveSince: new Date(),
        deadlinesVersion: 1,
        ownerId,
        destinationId,
        slug: `hos55-${crypto.randomUUID()}`,
        name: 'HOS-55 listing',
        summary: 'Listing of the multi-unit suites.',
        type: 'CABIN' as const,
        description: 'Listing inserted by the multi-unit integration suites.'
    };
}

const NOUN_BY_FAMILY: Readonly<Record<AccommodationFamily, UnitNoun | null>> = {
    SINGLE: null,
    COMPLEX: 'CABIN',
    HOTEL: 'ROOM'
};

/** Inserts a listing of the given family and returns its id. */
export async function seedListing({
    db,
    owner,
    family = 'COMPLEX'
}: {
    readonly db: DrizzleClient;
    readonly owner: SeededOwner;
    readonly family?: AccommodationFamily;
}): Promise<string> {
    const [row] = await db
        .insert(accommodations)
        .values({ ...listingValues(owner), family, unitNoun: NOUN_BY_FAMILY[family] })
        .returning({ id: accommodations.id });
    if (!row) throw new Error('Failed to insert listing');
    return row.id;
}

/** Inserts a unit group and returns its id. */
export async function seedGroup({
    db,
    accommodationId,
    ...overrides
}: { readonly db: DrizzleClient; readonly accommodationId: string } & Partial<
    typeof accommodationUnitGroups.$inferInsert
>): Promise<string> {
    const [row] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId, name: 'Cabaña para 4', ...overrides })
        .returning({ id: accommodationUnitGroups.id });
    if (!row) throw new Error('Failed to insert unit group');
    return row.id;
}

/** Inserts a unit and returns its id. */
export async function seedUnit({
    db,
    accommodationId,
    unitGroupId,
    ...overrides
}: {
    readonly db: DrizzleClient;
    readonly accommodationId: string;
    readonly unitGroupId: string;
} & Partial<typeof accommodationUnits.$inferInsert>): Promise<string> {
    const [row] = await db
        .insert(accommodationUnits)
        .values({
            accommodationId,
            unitGroupId,
            name: `Unidad ${crypto.randomUUID().slice(0, 8)}`,
            ...overrides
        })
        .returning({ id: accommodationUnits.id });
    if (!row) throw new Error('Failed to insert unit');
    return row.id;
}

/** A group and how many identical units it gets. */
export type GroupSeed = Omit<Partial<Parameters<typeof seedGroup>[0]>, 'db' | 'accommodationId'> & {
    readonly units?: number;
    readonly unit?: Omit<
        Partial<Parameters<typeof seedUnit>[0]>,
        'db' | 'accommodationId' | 'unitGroupId'
    >;
};

/** Ids of a seeded group. */
export interface SeededGroup {
    readonly groupId: string;
    readonly unitIds: readonly string[];
}

/** Inserts a complex (published by default) with its groups and units. */
export async function seedComplex({
    tx,
    owner,
    groups,
    status = PublicationStatusEnum.PUBLISHED,
    family = 'COMPLEX'
}: {
    readonly tx: DrizzleClient;
    readonly owner: SeededOwner;
    readonly groups: readonly GroupSeed[];
    readonly status?: PublicationStatusEnum;
    readonly family?: 'COMPLEX' | 'HOTEL';
}): Promise<{ readonly id: string; readonly groups: readonly SeededGroup[] }> {
    const id = await seedListing({ db: tx, owner, family });
    await tx
        .update(accommodations)
        .set({ publicationStatus: status })
        .where(eq(accommodations.id, id));
    const seeded: SeededGroup[] = [];
    for (const { units = 1, unit, ...values } of groups) {
        const groupId = await seedGroup({
            db: tx,
            accommodationId: id,
            priceMinor: 5_000_000,
            ...values
        });
        const unitIds: string[] = [];
        for (let index = 0; index < units; index += 1) {
            unitIds.push(
                await seedUnit({
                    db: tx,
                    accommodationId: id,
                    unitGroupId: groupId,
                    status: 'PUBLISHED',
                    ...unit
                })
            );
        }
        seeded.push({ groupId, unitIds });
    }
    return { id, groups: seeded };
}

/** Blocks the given days of a unit. */
export async function block({
    tx,
    owner,
    accommodationId,
    unitId,
    days
}: {
    readonly tx: DrizzleClient;
    readonly owner: SeededOwner;
    readonly accommodationId: string;
    readonly unitId: string | undefined;
    readonly days: readonly string[];
}): Promise<void> {
    if (!unitId) throw new Error('missing unit');
    await tx.insert(accommodationOccupancy).values(
        days.map((date) => ({
            accommodationId,
            unitId,
            date,
            source: 'MANUAL' as const,
            createdById: owner.ownerId
        }))
    );
}

const model = new AccommodationModel();

/** Runs the three readers, checks that they agree, and returns the ids in order. */
export async function searchIds({
    tx,
    owner,
    params,
    publishedOnly = true
}: {
    readonly tx: DrizzleClient;
    readonly owner: SeededOwner;
    readonly params: Partial<AccommodationSearchInput>;
    readonly publishedOnly?: boolean;
}): Promise<readonly string[]> {
    const input = {
        ...params,
        destinationId: owner.destinationId,
        page: 1,
        pageSize: 50,
        publishedOnly
    } as AccommodationSearchInput & { publishedOnly: boolean };
    const plain = await model.search(input, tx);
    const related = await model.searchWithRelations(input, tx);
    const { count } = await model.countByFilters(input, tx);
    const ids = plain.items.map((item) => item.id);
    expect(related.items.map((item) => item.id)).toEqual(ids);
    expect([plain.total, related.total, count]).toEqual([ids.length, ids.length, ids.length]);
    return ids;
}
