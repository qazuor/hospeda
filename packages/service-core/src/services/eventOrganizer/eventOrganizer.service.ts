import { EventOrganizerModel, eventOrganizers, safeIlike } from '@repo/db';
import type {
    EntityOptionsItem,
    EventOrganizer,
    EventOrganizerCreateInput,
    EventOrganizerListInput,
    EventOrganizerSearchInput,
    VisibilityEnum
} from '@repo/schemas';
import {
    EventOrganizerAdminSearchSchema,
    EventOrganizerCreateInputSchema,
    EventOrganizerSearchInputSchema,
    EventOrganizerUpdateInputSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { BaseCrudService } from '../../base/base.crud.service';
import type { CrudNormalizersFromSchemas } from '../../base/base.crud.types';
import type {
    Actor,
    PaginatedListOutput,
    ServiceConfig,
    ServiceContext,
    ServiceOutput
} from '../../types';
import { ServiceError } from '../../types';
import { checkCanFindOptions, hasPermission } from '../../utils';
import { normalizeCreateInput, normalizeUpdateInput } from './eventOrganizer.normalizers';
import {
    checkCanAdminList,
    checkCanCreateEventOrganizer,
    checkCanDeleteEventOrganizer,
    checkCanRestoreEventOrganizer,
    checkCanUpdateEventOrganizer
} from './eventOrganizer.permissions';

/**
 * Service for managing event organizers. Implements business logic, permissions, and hooks for EventOrganizer entities.
 * @extends BaseCrudService
 */
export class EventOrganizerService extends BaseCrudService<
    EventOrganizer,
    EventOrganizerModel,
    typeof EventOrganizerCreateInputSchema,
    typeof EventOrganizerUpdateInputSchema,
    typeof EventOrganizerSearchInputSchema
> {
    static readonly ENTITY_NAME = 'eventOrganizer';
    protected readonly entityName = EventOrganizerService.ENTITY_NAME;
    protected readonly model: EventOrganizerModel;

    protected readonly createSchema = EventOrganizerCreateInputSchema;
    protected readonly updateSchema = EventOrganizerUpdateInputSchema;
    protected readonly searchSchema = EventOrganizerSearchInputSchema;

    protected getDefaultListRelations() {
        return undefined;
    }
    protected readonly normalizers: CrudNormalizersFromSchemas<
        typeof EventOrganizerCreateInputSchema,
        typeof EventOrganizerUpdateInputSchema,
        typeof EventOrganizerSearchInputSchema
    > = {
        create: normalizeCreateInput,
        update: normalizeUpdateInput
    };
    constructor(ctx: ServiceConfig, model?: EventOrganizerModel) {
        super(ctx, EventOrganizerService.ENTITY_NAME);
        this.model = model ?? new EventOrganizerModel();
        /** Uses default _executeAdminSearch() - all filter fields map directly to table columns. */
        this.adminSearchSchema = EventOrganizerAdminSearchSchema;
    }

    /**
     * Lightweight relation-selector lookup (SPEC-169 §5.5 / decision D4).
     *
     * Returns minimal `{ id, label, slug }` items for populating admin relation selectors
     * WITHOUT requiring a broad view grant. Gating is admin-panel access only (see
     * {@link checkCanFindOptions}); the route mirrors this with an `ACCESS_PANEL_ADMIN`-only
     * middleware gate.
     *
     * Results are DRAFT-inclusive (the model's `findAll` only excludes soft-deleted rows,
     * never publication state) so relations can target unpublished organizers.
     *
     * @param actor - The actor performing the lookup (must hold admin-panel access).
     * @param params - `{ q?: string, limit?: number }` — optional search term + result cap.
     * @param ctx - Optional service context (transaction).
     * @returns A `ServiceOutput` with `{ items }` of event organizer options.
     */
    public async findOptions(
        actor: Actor,
        params: { q?: string; limit?: number },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ items: EntityOptionsItem[] }>> {
        const resolvedCtx: ServiceContext = { hookState: {}, ...ctx };
        return this.runWithLoggingAndValidation({
            methodName: 'findOptions',
            input: { actor, ...params },
            schema: z.object({
                q: z.string().trim().min(1).optional(),
                limit: z.number().int().min(1).max(100).default(20)
            }),
            ctx: resolvedCtx,
            execute: async (validatedInput, validatedActor, execCtx) => {
                checkCanFindOptions(validatedActor);

                const trimmedQ = validatedInput.q?.trim();
                const additionalConditions: SQL[] =
                    trimmedQ && trimmedQ.length > 0
                        ? [safeIlike(eventOrganizers.name, trimmedQ)]
                        : [];

                const { items } = await this.model.findAll(
                    {},
                    { page: 1, pageSize: validatedInput.limit },
                    additionalConditions,
                    execCtx?.tx
                );

                const options: EntityOptionsItem[] = items.map((item) => ({
                    id: item.id,
                    label: item.name,
                    slug: item.slug
                }));

                return { items: options };
            }
        });
    }

    // --- Permission Hooks ---
    protected async _canCreate(actor: Actor, _data: EventOrganizerCreateInput) {
        checkCanCreateEventOrganizer(actor);
    }
    protected async _canUpdate(actor: Actor, _entity: EventOrganizer) {
        checkCanUpdateEventOrganizer(actor);
    }
    protected async _canSoftDelete(actor: Actor, _entity: EventOrganizer) {
        checkCanDeleteEventOrganizer(actor);
    }
    protected async _canHardDelete(actor: Actor, _entity: EventOrganizer) {
        checkCanDeleteEventOrganizer(actor);
    }
    protected async _canRestore(actor: Actor, _entity: EventOrganizer) {
        checkCanRestoreEventOrganizer(actor);
    }
    protected async _canView(_actor: Actor, _entity: EventOrganizer) {
        // Public: all users can view event organizers
        return;
    }
    protected async _canList(_actor: Actor) {
        // Public: all users can list event organizers
        return;
    }
    protected async _canSearch(_actor: Actor) {
        // Public: all users can search event organizers
        return;
    }
    protected async _canCount(_actor: Actor) {
        // Public: all users can count event organizers
        return;
    }
    protected async _canUpdateVisibility(
        actor: Actor,
        _entity: EventOrganizer,
        _newVisibility: VisibilityEnum
    ) {
        if (!hasPermission(actor, PermissionEnum.EVENT_ORGANIZER_MANAGE)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Forbidden: missing EVENT_ORGANIZER_MANAGE permission'
            );
        }
    }
    /**
     * @inheritdoc
     * Verifies admin access via base class, then checks entity-specific permission.
     */
    protected async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkCanAdminList(actor);
    }
    // --- Core Logic ---
    protected async _executeSearch(
        params: EventOrganizerSearchInput,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<EventOrganizer>> {
        // BaseCrudRead.search strips page/pageSize/sortBy/sortOrder from params
        // and republishes them on ctx.pagination (SPEC-088). Read them from ctx so
        // the caller-provided pagination is honored (HOS-1900, HOS-1904).
        const page = ctx.pagination?.page;
        const pageSize = ctx.pagination?.pageSize;
        // Deterministic default: without an ORDER BY, LIMIT/OFFSET paging is
        // non-deterministic in Postgres. BaseModel.findAll accepts a single sort key only,
        // so ties on `name` are not broken by a secondary key.
        // The schema always defaults sortOrder, so it is only honored with an explicit sortBy.
        const sortBy = ctx.pagination?.sortBy ?? 'name';
        const sortOrder = ctx.pagination?.sortBy ? ctx.pagination.sortOrder : 'asc';
        const { q, name, ...otherFilters } = params;
        const where: Record<string, unknown> = { ...otherFilters };
        if (name) where.name = name;

        const additionalConditions: SQL[] = [];
        if (q) {
            additionalConditions.push(safeIlike(eventOrganizers.name, q));
        }
        return this.model.findAll(
            where,
            { page, pageSize, sortBy, sortOrder },
            additionalConditions
        );
    }

    protected async _executeCount(
        params: EventOrganizerSearchInput,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<{ count: number }> {
        const {
            page: _page,
            pageSize: _pageSize,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            q,
            name,
            ...otherFilters
        } = params;
        const where: Record<string, unknown> = { ...otherFilters };
        if (name) where.name = name;

        const additionalConditions: SQL[] = [];
        if (q) {
            additionalConditions.push(safeIlike(eventOrganizers.name, q));
        }
        const count = await this.model.count(where, { additionalConditions });
        return { count };
    }

    /**
     * Searches for event organizers for list display.
     * @param actor - The actor performing the action
     * @param params - The list parameters
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Event organizers list
     */
    public async searchForList(
        actor: Actor,
        params: EventOrganizerListInput,
        ctx?: ServiceContext
    ): Promise<{ items: EventOrganizer[]; total: number }> {
        await this._canList(actor);
        const { page = 1, pageSize = 10, q, name, sortBy, sortOrder, ...otherFilters } = params;

        const where: Record<string, unknown> = { ...otherFilters };
        const additionalConditions: SQL[] = [];

        if (name) {
            additionalConditions.push(safeIlike(eventOrganizers.name, name));
        }
        if (q) {
            additionalConditions.push(safeIlike(eventOrganizers.name, q));
        }

        const result = await this.model.findAll(
            where,
            { page, pageSize, sortBy, sortOrder },
            additionalConditions,
            ctx?.tx
        );
        return {
            items: result.items,
            total: result.total
        };
    }

    /**
     * Gets the number of events organized by this event organizer.
     * Note: Returns 0 until EventModel supports counting by organizerId.
     * @param actor - The actor performing the action
     * @param id - The event organizer ID
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Count of events for this organizer
     */
    public async getEventCount(
        actor: Actor,
        id: string,
        ctx?: ServiceContext
    ): Promise<{ count: number }> {
        await this._canView(actor, { id } as EventOrganizer);

        const organizer = await this.model.findById(id, ctx?.tx);
        if (!organizer) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                `Event organizer with id '${id}' not found`
            );
        }

        // Placeholder: EventModel does not yet support counting by organizerId
        this.logger.warn(
            `[EventOrganizerService.getEventCount] Returning placeholder count=0 for organizer ${id}`
        );
        return { count: 0 };
    }

    /**
     * Gets statistics for an event organizer.
     * Note: Returns zeroed stats until EventModel supports aggregations by organizerId.
     * @param actor - The actor performing the action
     * @param id - The event organizer ID
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Statistics for this organizer
     */
    public async getStats(
        actor: Actor,
        id: string,
        ctx?: ServiceContext
    ): Promise<{
        totalEvents: number;
        activeEvents: number;
        upcomingEvents: number;
        pastEvents: number;
    }> {
        await this._canView(actor, { id } as EventOrganizer);

        const organizer = await this.model.findById(id, ctx?.tx);
        if (!organizer) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                `Event organizer with id '${id}' not found`
            );
        }

        // Placeholder: EventModel does not yet support aggregations by organizerId
        this.logger.warn(
            `[EventOrganizerService.getStats] Returning placeholder stats for organizer ${id}`
        );
        return {
            totalEvents: 0,
            activeEvents: 0,
            upcomingEvents: 0,
            pastEvents: 0
        };
    }
}
