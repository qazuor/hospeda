/**
 * Fixtures shared by the multi-unit accommodation suites (HOS-55).
 */
import type { AccommodationFamily, UnitNoun } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { expect } from 'vitest';
import {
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
