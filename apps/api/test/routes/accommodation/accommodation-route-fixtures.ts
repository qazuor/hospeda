/**
 * Shared fixtures for the accommodation gallery/media route tests.
 *
 * Every request must carry `user-agent`: `validationMiddleware` answers
 * `400 MISSING_REQUIRED_HEADER` before authentication otherwise, so a test that omits it
 * never reaches the route it names (HOS-2805).
 *
 * Do NOT stub `src/utils/actor.js` to fake the actor: the auth middleware chain reads
 * through that module too, so every request becomes a 500 before routing. The
 * `x-mock-actor-*` headers are the route-test actor convention.
 *
 * Listing-access routes (`listingAccess` in the route declaration) read the listing and
 * the plan through `getListingAccessPorts()`. A file that wants to reach the handler
 * mocks that module with {@link listingAccessPortsFactory}:
 *
 * ```ts
 * vi.mock('../../src/utils/listing-access/ports', async () =>
 *     (await import('./accommodation/accommodation-route-fixtures')).listingAccessPortsFactory()
 * );
 * ```
 *
 * @module test/routes/accommodation/accommodation-route-fixtures
 */

import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';

/** Transport header every request needs to get past `validationMiddleware`. */
export const UA_HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

/** Headers for a JSON request body. */
export const JSON_HEADERS = { ...UA_HEADERS, 'content-type': 'application/json' } as const;

/** The mock actor id (a valid v4 UUID). It is also the owner of the stubbed listing. */
export const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/** The stubbed accommodation id (a valid v4 UUID). */
export const ACCOMMODATION_ID = '00000000-0000-4000-8000-000000000001';

/** A media row id (a valid v4 UUID). */
export const MEDIA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** An id that no stub knows (a valid v4 UUID). */
export const MISSING_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

/**
 * Headers that authenticate the request through the mock-actor gate.
 *
 * @param input.role - A `RoleEnum` value; an invalid one answers 400.
 * @param input.permissions - Permission strings the actor holds.
 * @param input.json - Adds `content-type: application/json` when the request has a body.
 * @returns A header record that includes `user-agent`.
 */
export const actorHeaders = ({
    role = 'USER',
    permissions = [],
    json = false
}: {
    readonly role?: string;
    readonly permissions?: readonly string[];
    readonly json?: boolean;
} = {}): Record<string, string> => ({
    ...(json ? JSON_HEADERS : UA_HEADERS),
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': role,
    'x-mock-actor-permissions': JSON.stringify(permissions)
});

/**
 * Builds the module that replaces `src/utils/listing-access/ports`: the listing is
 * a PUBLISHED accommodation owned by {@link ACTOR_ID}, covered by the BASE plan with
 * the entitlement and photo cap the gallery routes need. Nothing reaches the database.
 *
 * @param input.facts - Overrides for the stubbed listing facts.
 * @param input.entries - Replaces the effective-set entries.
 * @returns The mocked module shape.
 */
export const listingAccessPortsFactory = ({
    facts = {},
    entries = [
        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
        { key: 'max_photos_per_accommodation', value: 15, strategy: 'SUM' }
    ]
}: {
    readonly facts?: Readonly<Record<string, unknown>>;
    readonly entries?: ReadonlyArray<{
        readonly key: string;
        readonly value: number | boolean;
        readonly strategy: 'MAX' | 'SUM';
    }>;
} = {}) => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: {
                ownerId: ACTOR_ID,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                ...facts
            },
            ownerId: ACTOR_ID
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: VerticalEnum.ACCOMMODATION,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [...entries]
            })
    })
});
