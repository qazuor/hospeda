/**
 * Where the listings of the test users are placed.
 *
 * @module test-users/hostDestination
 */
import { DestinationModel } from '@repo/db';
import type { Destination } from '@repo/schemas';
import { DestinationTypeEnum } from '@repo/schemas';

/**
 * Fallback CITY destination slug used when resolving where to place a host's
 * seed accommodation. Seeded by the required destination seed
 * (`src/data/destination/011-destination-concepcion-del-uruguay.json`), so it
 * is present on any DB that has run `--required` (the precondition for
 * `--test-users`, per `packages/seed/CLAUDE.md`).
 */
const DEFAULT_DESTINATION_SLUG = 'concepcion-del-uruguay';

/**
 * Fallback coordinates (Concepción del Uruguay) used only when the resolved
 * destination has no `location.coordinates` populated.
 */
const DEFAULT_COORDINATES = { lat: '-32.4833', long: '-58.2283' } as const;

/**
 * Resolves the CITY destination to use for host seed accommodations.
 *
 * Tries the well-known `concepcion-del-uruguay` slug first (fast path — it is
 * required seed data). Falls back to the first available CITY destination
 * (sorted by slug for determinism) so this does not hard-fail on a DB where
 * that specific city was renamed or removed. Throws a clear, actionable error
 * if no CITY destination exists at all — the required seed must run first.
 *
 * @throws {Error} When no CITY destination exists in the database.
 */
async function findHostAccommodationDestination(
    destinationModel: DestinationModel
): Promise<Destination> {
    const bySlug = await destinationModel.findOne({
        slug: DEFAULT_DESTINATION_SLUG,
        destinationType: DestinationTypeEnum.CITY
    });
    if (bySlug) {
        return bySlug;
    }

    const { items } = await destinationModel.findAll(
        { destinationType: DestinationTypeEnum.CITY, deletedAt: null },
        { page: 1, pageSize: 1, sortBy: 'slug', sortOrder: 'asc' }
    );
    const fallback = items[0];
    if (!fallback) {
        throw new Error(
            `No CITY destination found in the database (tried slug "${DEFAULT_DESTINATION_SLUG}" and a generic CITY fallback). Run the required seed (pnpm --filter @repo/seed seed --required) before seedTestUsers.`
        );
    }
    return fallback;
}

/**
 * Resolves the destination and coordinates where a seed listing is placed.
 *
 * @throws {Error} When no CITY destination exists in the database.
 */
export async function resolveHostAccommodationDestination(): Promise<{
    readonly destinationId: string;
    readonly coordinates: { readonly lat: string; readonly long: string };
}> {
    const destination = await findHostAccommodationDestination(new DestinationModel());
    return {
        destinationId: destination.id,
        coordinates: destination.location?.coordinates ?? DEFAULT_COORDINATES
    };
}
