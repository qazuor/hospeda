import type {
    IntegrationBackfillReport,
    IntegrationBackfillStarted,
    IntegrationClient,
    IntegrationClientListItem,
    IntegrationClientReveal,
    IntegrationDeliveryAdminItem,
    IntegrationQuarantinedEvent
} from '@repo/schemas';

/**
 * Admin integrations wire types (HOS-2780).
 *
 * The Zod DTOs in `@repo/schemas` describe `Date` fields, but JSON delivers ISO
 * strings. {@link Wire} maps every `Date` to `string` so a component never
 * pretends it holds a `Date` it did not parse.
 */

/** Maps `Date` fields (also nullable ones) of a DTO to ISO strings. */
export type Wire<T> = {
    [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K];
};

/** A client as the admin list returns it. */
export type WireClientListItem = Wire<IntegrationClientListItem>;

/** A client without the delivery counts. */
export type WireClient = Wire<IntegrationClient>;

/** One delivery row. */
export type WireDelivery = Wire<IntegrationDeliveryAdminItem>;

/** One quarantined event row. */
export type WireQuarantinedEvent = Wire<IntegrationQuarantinedEvent>;

/** The one-time reveal of a creation or rotation. */
export type WireReveal = Omit<IntegrationClientReveal, 'client'> & { readonly client: WireClient };

/** Backfill report (no dates): the answer of a dry run. */
export type WireBackfillReport = IntegrationBackfillReport;

/** A real backfill started in the background of the API (HTTP 202). */
export type WireBackfillStarted = IntegrationBackfillStarted;

/** What the backfill route answers: a dry-run report, or a started real run. */
export type WireBackfillResponse = WireBackfillReport | WireBackfillStarted;

/** Body of the client list. */
export type ClientListData = {
    readonly items: readonly WireClientListItem[];
    readonly oldestUntranslatedFactAgeSeconds: number | null;
};

/** Pagination block of the admin list routes. */
export type PaginationData = {
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly totalPages: number;
};

/** A paginated admin list body. */
export type PagedData<T> = {
    readonly items: readonly T[];
    readonly pagination: PaginationData;
};
