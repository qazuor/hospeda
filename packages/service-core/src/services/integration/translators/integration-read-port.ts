import {
    type DrizzleClient,
    destinations,
    eq,
    isPseudonymizedEmail,
    planVersions,
    users
} from '@repo/db';
import type { DestinationTypeEnum } from '@repo/schemas';
import {
    createIntegrationBillingReadPort,
    type IntegrationBillingDeps,
    type IntegrationBillingReadPort
} from './integration-billing-read-port';

/** A listing vertical as the contract names it (partner maps to a listing, spec 8.6). */
export type IntegrationListingVerticalName = 'accommodation' | 'venue' | 'experience' | 'partner';

/** The destination a listing points at, as the listing events carry it. */
export interface IntegrationListingDestination {
    /** `destinations.name` of the listing's own destination. */
    readonly name: string;
    /**
     * The nearest CITY or TOWN in the destination's ancestry, itself included; null
     * when there is none (a listing placed at a region or department).
     */
    readonly city: string | null;
}

/**
 * The narrow read port the HOS-2780 translators receive (spec 7.4): the state a
 * translator needs that is not in the fact. Every method is a read; translators stay
 * pure given this port, so each case is a unit test with a fake. The billing reads
 * (PR 3) live in {@link IntegrationBillingReadPort}.
 */
export interface IntegrationReadPort extends IntegrationBillingReadPort {
    /**
     * Whether the account is closed now (action 24: `deleted_at` set over a
     * pseudonymised mailbox). From `account.closed` on, no event of that user carries
     * personal fields (spec 7.4, 7.12; AC-22).
     */
    readonly isUserClosed: (input: { readonly userId: string }) => Promise<boolean>;
    /** The listing's destination name and city, or null when the id matches nothing. */
    readonly readDestination: (input: {
        readonly destinationId: string;
    }) => Promise<IntegrationListingDestination | null>;
    /** Absolute URL of a published listing's public page, or null when unknown. */
    readonly listingPublicUrl: (input: {
        readonly vertical: IntegrationListingVerticalName;
        readonly slug: string;
    }) => string | null;
    /**
     * Whether the partner owner's plan grants the public page (gold). A silver partner
     * has no page (HOS-294), so its `publicUrl` is null (spec 8.6).
     */
    readonly partnerHasPublicPage: (input: { readonly ownerUserId: string }) => Promise<boolean>;
    /** The vertical of a plan version, or null when the id matches nothing. */
    readonly readPlanVersionVertical: (input: {
        readonly planVersionId: string;
    }) => Promise<string | null>;
}

/**
 * The reads that live outside service-core and are injected by the composition root
 * (`apps/api`): the web's public URLs, the partner effective set and the verticals'
 * plan-change direction.
 */
export interface IntegrationTranslatorDeps extends IntegrationBillingDeps {
    /** Builds a listing's public URL; absent → every `publicUrl` is null. */
    readonly listingPublicUrl?: IntegrationReadPort['listingPublicUrl'];
    /** Reads the partner public-page entitlement; absent → every partner reads as silver. */
    readonly partnerHasPublicPage?: IntegrationReadPort['partnerHasPublicPage'];
}

/** Destination types that name a city on the wire. */
const CITY_DESTINATION_TYPES: ReadonlySet<string> = new Set<`${DestinationTypeEnum}`>([
    'CITY',
    'TOWN'
]);

/** Deepest destination tree walked looking for a city (country → neighborhood is 7). */
const MAX_DESTINATION_DEPTH = 8;

/**
 * Builds the production read port bound to one fact's savepoint (`tx`).
 *
 * @param input - `{ tx, deps }`: the savepoint and the injected reads.
 * @returns The read port.
 */
export function createIntegrationReadPort(input: {
    readonly tx: DrizzleClient;
    readonly deps?: IntegrationTranslatorDeps;
}): IntegrationReadPort {
    const { tx, deps } = input;
    return {
        ...createIntegrationBillingReadPort({ tx, deps }),
        isUserClosed: async ({ userId }) => {
            const [row] = await tx
                .select({ email: users.email, deletedAt: users.deletedAt })
                .from(users)
                .where(eq(users.id, userId))
                .limit(1);
            return (
                row !== undefined &&
                row.deletedAt !== null &&
                isPseudonymizedEmail({ email: row.email })
            );
        },
        readDestination: async ({ destinationId }) => {
            let name: string | null = null;
            let city: string | null = null;
            let currentId: string | null = destinationId;
            for (let depth = 0; currentId !== null && depth < MAX_DESTINATION_DEPTH; depth += 1) {
                const [row] = await tx
                    .select({
                        name: destinations.name,
                        type: destinations.destinationType,
                        parentId: destinations.parentDestinationId
                    })
                    .from(destinations)
                    .where(eq(destinations.id, currentId))
                    .limit(1);
                if (!row) break;
                if (name === null) name = row.name;
                if (CITY_DESTINATION_TYPES.has(row.type)) {
                    city = row.name;
                    break;
                }
                currentId = row.parentId;
            }
            return name === null ? null : { name, city };
        },
        listingPublicUrl: (args) => deps?.listingPublicUrl?.(args) ?? null,
        partnerHasPublicPage: async (args) => (await deps?.partnerHasPublicPage?.(args)) ?? false,
        readPlanVersionVertical: async ({ planVersionId }) => {
            const [row] = await tx
                .select({ vertical: planVersions.vertical })
                .from(planVersions)
                .where(eq(planVersions.id, planVersionId))
                .limit(1);
            return row?.vertical ?? null;
        }
    };
}
