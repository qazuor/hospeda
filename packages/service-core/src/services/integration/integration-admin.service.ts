/**
 * Admin operations of the outbound integrations outbox (HOS-2780 spec 7.9, 7.11,
 * section 9): the client list with its delivery counts, the deliveries list and
 * requeue, the quarantined events list and the historical backfill.
 *
 * Plain functions with their own permission check and Zod parsing, like the client
 * service next to them. No response carries a key hash, an encrypted secret or a
 * plaintext credential (AC-21): the client view is `toIntegrationClientView`, and the
 * outbox reads never select a credential column.
 */

import {
    getDb,
    type IntegrationAdminModel,
    type IntegrationClientModel,
    type IntegrationFactModel,
    integrationAdminModel,
    integrationClientModel,
    integrationFactModel,
    type SelectIntegrationClient
} from '@repo/db';
import {
    IntegrationBackfillInputSchema,
    type IntegrationBackfillReport,
    type IntegrationClientListResponse,
    type IntegrationDeliveryAdminFilter,
    IntegrationDeliveryAdminFilterSchema,
    type IntegrationDeliveryAdminItem,
    type IntegrationEventType,
    type IntegrationQuarantinedEvent,
    PermissionEnum,
    RequeueIntegrationDeliveriesInputSchema,
    type RequeueIntegrationDeliveriesResult,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import type { Actor } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { runIntegrationBackfill } from './backfill-integration-events';
import type { IntegrationBackfillRestriction } from './backfill-integration-facts';
import { countIntegrationBackfillSourceRows } from './backfill-integration-sources';
import { toIntegrationClientView } from './integration-client.service';
import {
    createIntegrationTranslatorRegistry,
    registeredIntegrationTables
} from './integration-translator-registry';
import type { IntegrationTranslatorDeps } from './translators/integration-read-port';

/** Dependencies of the admin operations; every model defaults to its singleton. */
export interface IntegrationAdminServiceDeps {
    /** The clock every instant is read from. */
    readonly clock: { readonly now: () => Date };
    readonly adminModel?: IntegrationAdminModel;
    readonly clientModel?: IntegrationClientModel;
    readonly factModel?: IntegrationFactModel;
}

/** A page request. */
export interface IntegrationAdminPageRequest {
    readonly page: number;
    readonly pageSize: number;
}

/** A page of items and the total that matches. */
export interface IntegrationAdminPageResult<T> {
    readonly items: readonly T[];
    readonly total: number;
}

const PageSchema = z.object({
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1).max(100)
});

/** Throws FORBIDDEN unless the actor holds `permission` (never a role check). */
function requirePermission(input: {
    readonly actor: Actor;
    readonly permission: PermissionEnum;
}): void {
    if (input.actor.permissions.includes(input.permission)) return;
    throw new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        `Permission denied: ${input.permission} required`,
        undefined,
        'INTEGRATION_CLIENT_PERMISSION_DENIED'
    );
}

/** Parses an input or throws VALIDATION_ERROR with the Zod issues (paths and codes only). */
function parseInput<T extends z.ZodTypeAny>(input: {
    readonly schema: T;
    readonly value: unknown;
}): z.infer<T> {
    const parsed = input.schema.safeParse(input.value);
    if (parsed.success) return parsed.data;
    throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid integration admin input', {
        issues: parsed.error.issues.map((issue) => ({
            path: issue.path.map(String).join('.'),
            code: issue.code
        }))
    });
}

/** The client NOT_FOUND error. */
function clientNotFound(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.NOT_FOUND,
        'Integration client not found',
        undefined,
        'INTEGRATION_CLIENT_NOT_FOUND'
    );
}

/**
 * The admin client list (section 9): every live client with its `pending` / `failed` /
 * `dead` delivery counts, plus the global age of the oldest untranslated fact (facts
 * belong to no client). Requires `INTEGRATION_CLIENT_VIEW`.
 *
 * @param input - The actor and the dependencies.
 * @returns The clients and the backlog age in seconds (null when no fact is pending).
 * @throws ServiceError FORBIDDEN without the permission.
 */
export async function listIntegrationClientsForAdmin(input: {
    readonly actor: Actor;
    readonly deps: IntegrationAdminServiceDeps;
}): Promise<IntegrationClientListResponse> {
    requirePermission({ actor: input.actor, permission: PermissionEnum.INTEGRATION_CLIENT_VIEW });
    const { deps } = input;
    const clients = await (deps.clientModel ?? integrationClientModel).listLive();
    const counts = await (deps.adminModel ?? integrationAdminModel).countDeliveriesByClient();
    const tables = registeredIntegrationTables({
        registry: createIntegrationTranslatorRegistry().registry
    });
    const oldest = await (deps.factModel ?? integrationFactModel).readOldestPending({ tables });
    const now = deps.clock.now();
    return {
        items: clients.map((client) => {
            const of = (status: 'pending' | 'failed' | 'dead') =>
                counts.find((row) => row.clientId === client.id && row.status === status)?.count ??
                0;
            return {
                ...toIntegrationClientView({ client }),
                deliveryCounts: { pending: of('pending'), failed: of('failed'), dead: of('dead') }
            };
        }),
        oldestUntranslatedFactAgeSeconds:
            oldest === null
                ? null
                : Math.max(0, Math.floor((now.getTime() - oldest.getTime()) / 1000))
    };
}

/**
 * Lists deliveries, newest first, filtered by client and state. Requires
 * `INTEGRATION_CLIENT_VIEW`.
 *
 * @param input - The actor, the filters, the page and the dependencies.
 * @returns The page and the total.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR.
 */
export async function listIntegrationDeliveries(input: {
    readonly actor: Actor;
    readonly filter: IntegrationDeliveryAdminFilter;
    readonly page: IntegrationAdminPageRequest;
    readonly deps: IntegrationAdminServiceDeps;
}): Promise<IntegrationAdminPageResult<IntegrationDeliveryAdminItem>> {
    requirePermission({ actor: input.actor, permission: PermissionEnum.INTEGRATION_CLIENT_VIEW });
    const filter = parseInput({
        schema: IntegrationDeliveryAdminFilterSchema,
        value: input.filter
    });
    const page = parseInput({ schema: PageSchema, value: input.page });
    const result = await (input.deps.adminModel ?? integrationAdminModel).listDeliveries({
        ...page,
        ...(filter.clientId ? { clientId: filter.clientId } : {}),
        ...(filter.status ? { status: filter.status } : {})
    });
    return {
        items: result.items.map((row) => ({
            id: row.id,
            client: { id: row.clientId, slug: row.clientSlug, name: row.clientName },
            event: {
                id: row.eventId,
                seq: row.eventSeq,
                type: row.eventType as IntegrationEventType
            },
            status: row.status,
            attempts: row.attempts,
            lastHttpStatus: row.lastHttpStatus,
            lastError: row.lastError,
            nextAttemptAt: row.nextAttemptAt,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt
        })),
        total: result.total
    };
}

/**
 * Requeues `failed` and `dead` deliveries (spec 7.9): by ids, or every one of a client
 * in one state. Attempts restart at 0, the delivery is due now, and a new 7-day window
 * starts at its next attempt. Requires `INTEGRATION_CLIENT_MANAGE`.
 *
 * @param input - The actor, the requeue body and the dependencies.
 * @returns How many deliveries are pending again.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR.
 */
export async function requeueIntegrationDeliveries(input: {
    readonly actor: Actor;
    readonly input: unknown;
    readonly deps: IntegrationAdminServiceDeps;
}): Promise<RequeueIntegrationDeliveriesResult> {
    requirePermission({
        actor: input.actor,
        permission: PermissionEnum.INTEGRATION_CLIENT_MANAGE
    });
    const body = parseInput({
        schema: RequeueIntegrationDeliveriesInputSchema,
        value: input.input
    });
    const requeued = await (input.deps.adminModel ?? integrationAdminModel).requeueDeliveries({
        ...body,
        now: input.deps.clock.now()
    });
    return { requeued };
}

/**
 * Lists quarantined events (never delivered, kept for inspection), newest first.
 * Requires `INTEGRATION_CLIENT_VIEW`.
 *
 * @param input - The actor, the page and the dependencies.
 * @returns The page and the total.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR.
 */
export async function listQuarantinedIntegrationEvents(input: {
    readonly actor: Actor;
    readonly page: IntegrationAdminPageRequest;
    readonly deps: IntegrationAdminServiceDeps;
}): Promise<IntegrationAdminPageResult<IntegrationQuarantinedEvent>> {
    requirePermission({ actor: input.actor, permission: PermissionEnum.INTEGRATION_CLIENT_VIEW });
    const page = parseInput({ schema: PageSchema, value: input.page });
    const result = await (input.deps.adminModel ?? integrationAdminModel).listQuarantinedEvents(
        page
    );
    return {
        items: result.items.map((row) => ({ ...row, type: row.type as IntegrationEventType })),
        total: result.total
    };
}

/** Which client runs the backfill: by id (admin route) or by slug (script). */
export type IntegrationBackfillClientRef =
    | { readonly clientId: string }
    | { readonly clientSlug: string };

/** Dependencies of {@link runIntegrationClientBackfill}. */
export interface IntegrationBackfillServiceDeps extends IntegrationAdminServiceDeps {
    /** The translators' injected reads, from the composition root (`apps/api`). */
    readonly translatorDeps: IntegrationTranslatorDeps;
    /** Per-table row restriction (tests, replay of one entity). */
    readonly restrictTo?: IntegrationBackfillRestriction;
}

/** Loads the live client a backfill is run for, or throws NOT_FOUND. */
async function loadBackfillClient(input: {
    readonly client: IntegrationBackfillClientRef;
    readonly deps: IntegrationBackfillServiceDeps;
}): Promise<SelectIntegrationClient> {
    const model = input.deps.clientModel ?? integrationClientModel;
    const found =
        'clientId' in input.client
            ? await model.findById({
                  id: parseInput({ schema: z.string().uuid(), value: input.client.clientId })
              })
            : await model.findBySlug({ slug: input.client.clientSlug });
    if (!found || found.deletedAt !== null) throw clientNotFound();
    return found;
}

/** A backfill checked and ready to run: what the admin route starts in the background. */
export interface PreparedIntegrationClientBackfill {
    readonly clientId: string;
    /** The client's slug, as `pnpm integrations:backfill --client=<slug>` takes it. */
    readonly clientSlug: string;
    readonly dryRun: boolean;
    /** Runs the backfill (chunked, see `runIntegrationBackfill`) and builds the report. */
    readonly execute: () => Promise<IntegrationBackfillReport>;
    /**
     * How many source rows the run would read (`count(*)` per source, nothing built):
     * what the admin route weighs a synchronous dry run by before running it.
     */
    readonly countSourceRows: () => Promise<number>;
}

/**
 * Checks a backfill request and returns it ready to run, without running it (spec 7.11,
 * AC-19). Requires `INTEGRATION_CLIENT_MANAGE`. Every refusal happens here, so the admin
 * route can answer it before starting a real run in the background.
 *
 * Events are global (`integration_event` has no client column, and the feed serves
 * every client its subscribed types), so the client only names who asked for the run
 * and for whom it is reported: one run serves every client. Backfill events are
 * historical and never pushed; the client pulls them from the feed.
 *
 * @param input - The actor, the client (id or slug), the body (`{ dryRun? }`) and the dependencies.
 * @returns The client id, `dryRun`, the function that runs it and the one that counts
 *   its source rows.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR, NOT_FOUND.
 */
export async function prepareIntegrationClientBackfill(input: {
    readonly actor: Actor;
    readonly client: IntegrationBackfillClientRef;
    readonly input: unknown;
    readonly deps: IntegrationBackfillServiceDeps;
}): Promise<PreparedIntegrationClientBackfill> {
    requirePermission({
        actor: input.actor,
        permission: PermissionEnum.INTEGRATION_CLIENT_MANAGE
    });
    const body = parseInput({ schema: IntegrationBackfillInputSchema, value: input.input ?? {} });
    const client = await loadBackfillClient({ client: input.client, deps: input.deps });
    const translators = createIntegrationTranslatorRegistry(input.deps.translatorDeps);
    const execute = async (): Promise<IntegrationBackfillReport> => {
        const result = await runIntegrationBackfill({
            ...translators,
            dryRun: body.dryRun,
            now: input.deps.clock.now(),
            ...(input.deps.restrictTo ? { restrictTo: input.deps.restrictTo } : {})
        });
        return {
            clientId: client.id,
            dryRun: result.dryRun,
            facts: result.facts,
            inserted: result.inserted,
            skipped: result.skipped,
            quarantined: result.quarantined,
            deferred: result.deferred,
            byType: [...result.byType],
            failures: [...result.failures]
        };
    };
    const countSourceRows = () =>
        countIntegrationBackfillSourceRows({
            tx: getDb(),
            ...(input.deps.restrictTo ? { restrictTo: input.deps.restrictTo } : {})
        });
    return {
        clientId: client.id,
        clientSlug: client.slug,
        dryRun: body.dryRun,
        execute,
        countSourceRows
    };
}

/**
 * The historical backfill run for one client, start to end (the script's path):
 * {@link prepareIntegrationClientBackfill}, then its `execute`.
 *
 * @param input - The actor, the client (id or slug), the body (`{ dryRun? }`) and the dependencies.
 * @returns The report: inserted and skipped per type, quarantined, deferred, untranslatable rows.
 * @throws ServiceError FORBIDDEN, VALIDATION_ERROR, NOT_FOUND.
 */
export async function runIntegrationClientBackfill(input: {
    readonly actor: Actor;
    readonly client: IntegrationBackfillClientRef;
    readonly input: unknown;
    readonly deps: IntegrationBackfillServiceDeps;
}): Promise<IntegrationBackfillReport> {
    const prepared = await prepareIntegrationClientBackfill(input);
    return prepared.execute();
}
