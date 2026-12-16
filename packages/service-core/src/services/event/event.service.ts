import {
    buildSearchCondition,
    EventMediaModel,
    EventModel,
    eventLocations as eventLocationsTable,
    events as eventTable,
    getDb
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ImageProvider } from '@repo/media/server';
import { resolveEnvironment } from '@repo/media/server';
import type {
    ContentLifecycleStateInput,
    ContentModerationChangeInput,
    ContentPublishStateInput,
    EntityOptionsItem,
    Event,
    EventByAuthorInput,
    EventByCategoryInput,
    EventByLocationInput,
    EventByOrganizerInput,
    EventCreateInput,
    EventFreeInput,
    EventLocation,
    EventSearchInput,
    EventSummaryInput,
    EventSummaryOutput,
    EventUpcomingInput,
    EventUpdateInput
} from '@repo/schemas';
import {
    type EntityFilters,
    EventAdminSearchSchema,
    EventByAuthorInputSchema,
    EventByCategoryInputSchema,
    EventByLocationInputSchema,
    EventByOrganizerInputSchema,
    EventCreateInputSchema,
    EventFreeInputSchema,
    EventSearchInputSchema,
    EventSummaryInputSchema,
    EventUpcomingInputSchema,
    EventUpdateInputSchema,
    ServiceErrorCode,
    SlugRedirectEntityTypeEnum,
    type VisibilityEnum
} from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { BaseCrudService } from '../../base/base.crud.service';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import { diffTranslatableFields } from '../../translation/diff-translatable-fields';
import { getTranslationService } from '../../translation/translation-init';
import type {
    AdminSearchExecuteParams,
    PaginatedListOutput,
    ServiceConfig,
    ServiceContext,
    ServiceOutput
} from '../../types';
import { type Actor, ServiceError } from '../../types';
import { checkCanFindOptions, entityNotFoundError } from '../../utils';
import { projectEventLocationCityDestination } from '../eventLocation/eventLocation.projections';
import { applyPublicReadFloor } from '../moderation/public-read-floor';
import {
    buildEventDateConditions,
    buildEventPriceConditions,
    generateEventSlug
} from './event.helpers';
import { attachComposedEventMedia, attachComposedEventMediaList } from './event.media-read';
import { normalizeCreateInput, normalizeUpdateInput } from './event.normalizers';
import {
    checkCanAdminList,
    checkCanCreateEvent,
    checkCanDeleteEvent,
    checkCanHardDeleteEvent,
    checkCanListEvents,
    checkCanModerateEvent,
    checkCanRestoreEvent,
    checkCanSetEventLifecycleState,
    checkCanSetEventPublishState,
    checkCanUpdateEvent,
    checkCanViewEvent
} from './event.permissions';
import {
    attachPublishedSuccessors,
    createDbEventSuccessionReader,
    type EventSuccessionReader,
    schedulePredecessorRevalidation,
    validateSuccessionLink
} from './event.succession';
import type { EventHookState } from './event.types';

/** Entity-specific filter fields for event admin search. */
type EventEntityFilters = EntityFilters<typeof EventAdminSearchSchema>;

/**
 * Service for managing events.
 * Provides CRUD operations, search, and permission/lifecycle hooks for Event entities.
 * Extends BaseCrudService for homogeneous validation, error handling, and logging.
 */
export class EventService extends BaseCrudService<
    Event,
    EventModel,
    typeof EventCreateInputSchema,
    typeof EventUpdateInputSchema,
    typeof EventSearchInputSchema
> {
    static readonly ENTITY_NAME = 'event';
    protected readonly entityName = EventService.ENTITY_NAME;
    /** HOS-3080: a slug change records the retired slug, so the old URL can 301. */
    protected override readonly slugHistoryEntityType = SlugRedirectEntityTypeEnum.EVENT;
    private static readonly revalidationLogger = createLogger('event-revalidation');
    protected readonly model: EventModel;

    protected readonly createSchema = EventCreateInputSchema;
    protected readonly updateSchema = EventUpdateInputSchema;
    protected readonly searchSchema = EventSearchInputSchema;

    protected getDefaultListRelations() {
        // `tags` is intentionally excluded: r_entity_tag is polymorphic
        // (entityType + entityId composite reference) and Drizzle's relational
        // query API cannot resolve polymorphic relations natively. Tags must
        // be loaded via a separate query in callers that need them.
        return { author: true, organizer: true, location: true };
    }

    /**
     * Relations for public card surfaces (listing + home). Like the default
     * list relations but `location` is loaded with its nested `destination` so
     * cards can show the originating city (SPEC-095). The raw nested
     * `destination` is projected into `location.cityDestination` via
     * {@link projectEventLocationCity} before the response schema keeps
     * `cityDestination` and strips the raw `destination`.
     *
     * Kept separate from `getDefaultListRelations` so detail (`getById`) and
     * admin surfaces — which never surface the city — don't pay for an unused
     * destinations JOIN.
     */
    private getCardListRelations() {
        return { author: true, organizer: true, location: { destination: true } };
    }

    /**
     * Projects an event's eager-loaded `location.destination` relation into the
     * public `location.cityDestination` shape (SPEC-095) so event cards can
     * render the originating city/destination. Mirrors EventLocationService's
     * projection, reached one level down through the event's `location`
     * relation. Events without a loaded location are returned unchanged.
     */
    private projectEventLocationCity(event: Event): Event {
        const location = (event as { location?: EventLocation | null }).location;
        if (!location) return event;
        return {
            ...event,
            location: projectEventLocationCityDestination(location)
        } as Event;
    }

    /**
     * Returns the columns to search against when the `search` query param is provided.
     * Events are searched by name and description.
     */
    protected override getSearchableColumns(): string[] {
        return ['name', 'description'];
    }

    /**
     * Optional Cloudinary media provider for asset cleanup on hard delete.
     * When null, media cleanup is skipped (Cloudinary not configured).
     */
    private readonly mediaProvider: ImageProvider | null;

    /**
     * Model for the relational `event_media` table (HOS-390).
     *
     * Photos live in this table, not in the `events.media` JSONB blob, so every
     * read path has to rebuild the `media` shape consumers expect — see the
     * media-composition hooks below.
     */
    private readonly eventMediaModel: EventMediaModel;

    /**
     * Database port of the edition-succession logic (HOS-3086). Injectable so
     * unit tests can drive chains without Postgres.
     */
    private readonly successionReader: EventSuccessionReader;

    /**
     * Initializes a new instance of the EventService.
     * @param ctx - The service context, containing the logger and optional model.
     *   `eventMediaModel` is an optional injection point: unit tests that mock
     *   the entity model must supply a stub, otherwise the read hooks below
     *   query a database that was never initialized (see
     *   `makeEventMediaModelStub` in the test utils).
     * @param mediaProvider - Optional ImageProvider for Cloudinary cleanup on hard delete.
     */
    constructor(
        ctx: ServiceConfig & {
            model?: EventModel;
            eventMediaModel?: EventMediaModel;
            successionReader?: EventSuccessionReader;
        },
        mediaProvider?: ImageProvider | null
    ) {
        super(ctx, EventService.ENTITY_NAME);
        this.model = ctx.model ?? new EventModel();
        this.adminSearchSchema = EventAdminSearchSchema;
        this.mediaProvider = mediaProvider ?? null;
        this.eventMediaModel = ctx.eventMediaModel ?? new EventMediaModel();
        this.successionReader = ctx.successionReader ?? createDbEventSuccessionReader();
    }

    /**
     * Lightweight relation-selector lookup (SPEC-169 §5.5 / decision D4).
     *
     * Returns minimal `{ id, label, slug }` items for populating admin relation selectors
     * WITHOUT requiring a broad `EVENT_VIEW_ALL`-style grant. Gating is admin-panel access
     * only (see {@link checkCanFindOptions}); the route mirrors this with an
     * `ACCESS_PANEL_ADMIN`-only middleware gate.
     *
     * Results are DRAFT-inclusive (the model's `findAll` only excludes soft-deleted rows,
     * never publication state) so relations can target unpublished events.
     *
     * @param actor - The actor performing the lookup (must hold admin-panel access).
     * @param params - `{ q?: string, limit?: number }` — optional search term + result cap.
     * @param ctx - Optional service context (transaction).
     * @returns A `ServiceOutput` with `{ items }` of event options.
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
                const searchCondition =
                    trimmedQ && trimmedQ.length > 0
                        ? buildSearchCondition(trimmedQ, ['name'], this.model.getTable())
                        : undefined;

                const { items } = await this.model.findAll(
                    {},
                    { page: 1, pageSize: validatedInput.limit },
                    searchCondition ? [searchCondition] : undefined,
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

    /**
     * Overrides the base `update()` to store the entity ID in `ctx.hookState`
     * before the lifecycle hooks run.
     *
     * `_beforeUpdate` does not receive the entity ID in its parameters. Storing
     * the ID here lets `_beforeUpdate` fetch the pre-update entity and capture
     * its translatable field values into `ctx.hookState.previousTranslatableFields`
     * (SPEC-212 AC-5).
     *
     * @param actor - The actor performing the update.
     * @param id - The event ID.
     * @param data - The partial update payload.
     * @param ctx - Optional service context (transaction, hookState).
     * @returns The updated event or a service error.
     */
    public async update(
        actor: Actor,
        id: string,
        data: EventUpdateInput,
        ctx?: ServiceContext<EventHookState>
    ): Promise<ServiceOutput<Event>> {
        const resolvedCtx: ServiceContext<EventHookState> = { hookState: {}, ...ctx };
        if (resolvedCtx.hookState) {
            resolvedCtx.hookState.updateId = id;
        }
        try {
            return await super.update(actor, id, data, resolvedCtx as ServiceContext);
        } finally {
            if (resolvedCtx.hookState) {
                resolvedCtx.hookState.updateId = undefined;
            }
        }
    }

    /**
     * Permission hook: checks if the actor can create an event.
     */
    protected _canCreate(actor: Actor, _data: EventCreateInput): void {
        checkCanCreateEvent(actor);
    }

    /**
     * Permission hook: checks if the actor can update an event.
     */
    protected _canUpdate(actor: Actor, entity: Event): void {
        checkCanUpdateEvent(actor, entity);
    }

    /**
     * Permission hook: checks if the actor can soft-delete an event.
     */
    protected _canSoftDelete(actor: Actor, entity: Event): void {
        checkCanDeleteEvent(actor, entity);
    }

    /**
     * Permission hook: checks if the actor can hard-delete an event.
     */
    protected _canHardDelete(actor: Actor, _entity: Event): void {
        checkCanHardDeleteEvent(actor);
    }

    /**
     * Permission hook: checks if the actor can restore an event.
     */
    protected _canRestore(actor: Actor, _entity: Event): void {
        checkCanRestoreEvent(actor);
    }

    /**
     * Permission hook: checks if the actor can view an event.
     */
    protected _canView(actor: Actor, entity: Event): void {
        checkCanViewEvent(actor, entity);
    }

    /**
     * Permission hook: checks if the actor can list events.
     */
    protected _canList(actor: Actor): void {
        checkCanListEvents(actor);
    }

    /**
     * Permission hook: checks if the actor can search events.
     */
    protected _canSearch(actor: Actor): void {
        checkCanListEvents(actor);
    }

    /**
     * Permission hook: checks if the actor can count events.
     */
    protected _canCount(actor: Actor): void {
        checkCanListEvents(actor);
    }

    /**
     * Permission hook: checks if the actor can update the visibility of an event.
     * @param actor - The actor performing the action
     * @param entity - The event entity
     * @param newVisibility - The new visibility value
     */
    protected _canUpdateVisibility(
        actor: Actor,
        entity: Event,
        _newVisibility: VisibilityEnum
    ): void {
        checkCanUpdateEvent(actor, entity);
    }
    /**
     * @inheritdoc
     * Verifies admin access via base class, then checks entity-specific permission.
     */
    protected async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkCanAdminList(actor);
    }
    /**
     * Lifecycle hook: normalizes input before creating an event and generates slug.
     */
    protected async _beforeCreate(
        input: EventCreateInput,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Partial<Event>> {
        // HOS-3086: a new row has no predecessors, so only the target is checked.
        if (input.succeededByEventId) {
            await validateSuccessionLink({
                successorId: input.succeededByEventId,
                reader: this.successionReader
            });
        }
        const normalized = await normalizeCreateInput(input);

        // Only generate a slug if one is not already provided
        if (!normalized.slug) {
            // Ensure all required fields are present for slug generation
            if (!normalized.category || !normalized.name || !normalized.date?.start) {
                throw new Error(
                    'Missing required fields for slug generation: category, name, or date.start'
                );
            }
            const slug = await generateEventSlug(
                String(normalized.category),
                normalized.name,
                normalized.date.start
            );
            return { ...normalized, slug };
        }

        return normalized;
    }

    /**
     * Lifecycle hook: normalizes input before updating an event.
     * Also captures translatable field values from the entity BEFORE the update (SPEC-212 AC-5).
     *
     * ## The slug is NOT regenerated here (H-19)
     *
     * An event's slug is built once, in `_beforeCreate`, and an update leaves it
     * alone — the same contract `post` and `destination` already follow, where
     * `generateSlug` runs on create only. An update changes the slug solely when
     * the caller puts one in the payload.
     *
     * This hook used to regenerate it whenever `category`, `name` or
     * `date.start` were PRESENT in the input — not when their value changed. The
     * admin form posts every field on every save, so the condition was true on
     * every save, and `generateEventSlug` collided the event with itself
     * (`createUniqueSlug`'s existence probe does not exclude the current row)
     * and appended `-2`, then `-3`. In production the event "Novembeer" went
     * `novembeer-concepcion-del-uruguay-2026` →
     * `venue-novembeer-2026-11-01` → `…-2` in two saves, so its indexed
     * public URL 404'd because somebody edited its summary.
     *
     * The same block was also half of H-30: it demanded category, name AND
     * date.start together, so a diff-shaped body from the web editor (a rename
     * alone) hit the `Missing required fields` throw and answered 500.
     *
     * Renaming an event now leaves a slug carrying the old name. That is
     * cosmetic and deliberate: a stable URL is worth more than a slug that
     * reads well, and it is exactly how posts already behave.
     */
    protected async _beforeUpdate(
        input: EventUpdateInput,
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<Partial<Event>> {
        // SPEC-212 AC-5: capture translatable field values before the update so
        // _afterUpdate can diff and re-translate ONLY changed fields.
        const entityId = ctx.hookState?.updateId;
        if (entityId && ctx.hookState) {
            const snapshot = await this.model.findById(entityId, ctx.tx);
            ctx.hookState.previousTranslatableFields = {
                name: snapshot?.name ?? undefined,
                summary: snapshot?.summary ?? undefined,
                description: snapshot?.description ?? undefined
            };
        }

        // HOS-3086: no self-link, no cycle, the successor must exist.
        if (input.succeededByEventId) {
            await validateSuccessionLink({
                eventId: entityId,
                successorId: input.succeededByEventId,
                reader: this.successionReader
            });
        }

        return normalizeUpdateInput(input);
    }

    protected async _afterCreate(
        entity: Event,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Event> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'event',
                slug: entity.slug,
                id: entity.id
            });
        } catch (error) {
            EventService.revalidationLogger.warn(
                { error, entityType: 'event' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }

        // SPEC-212: fire-and-forget auto-translation
        const translationService = getTranslationService();
        if (translationService) {
            const fields: Record<string, string> = {};
            if (entity.name) fields.name = entity.name;
            if (entity.summary) fields.summary = entity.summary;
            if (entity.description) fields.description = entity.description;
            if (Object.keys(fields).length > 0) {
                void translationService
                    .translate({
                        entityType: 'event',
                        entityId: entity.id,
                        fields
                    })
                    .catch(() => {});
            }
        }

        return entity;
    }

    protected async _afterUpdate(
        entity: Event,
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<Event> {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'event',
                slug: entity.slug,
                id: entity.id
            });
        } catch (error) {
            EventService.revalidationLogger.warn(
                { error, entityType: 'event' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }

        this.revalidatePredecessors(entity.id);

        // SPEC-212 AC-5: fire-and-forget auto-translation for changed fields only.
        // previousTranslatableFields was captured by _beforeUpdate; diff to skip
        // fields whose Spanish source text did not change in this update.
        const translationService = getTranslationService();
        if (translationService) {
            const fields = diffTranslatableFields({
                previous: ctx.hookState?.previousTranslatableFields ?? {},
                // TYPE-WORKAROUND: the entity's typed shape carries many non-string
                // fields; diffTranslatableFields only reads the listed string columns.
                current: entity as unknown as Record<string, string | null | undefined>,
                fieldNames: ['name', 'summary', 'description']
            });
            if (Object.keys(fields).length > 0) {
                void translationService
                    .translate({
                        entityType: 'event',
                        entityId: entity.id,
                        fields
                    })
                    .catch(() => {});
            }
        }

        return entity;
    }

    protected async _afterUpdateVisibility(
        entity: Event,
        _actor: Actor,
        _ctx: ServiceContext
    ): Promise<Event> {
        this.revalidatePredecessors(entity.id);
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'event',
                slug: entity.slug,
                id: entity.id
            });
        } catch (error) {
            EventService.revalidationLogger.warn(
                { error, entityType: 'event' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return entity;
    }

    protected async _beforeRestore(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id);
        if (entity && ctx.hookState) {
            ctx.hookState.restoredEvent = {
                slug: entity.slug,
                id: entity.id
            };
        }
        return id;
    }

    protected async _afterRestore(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<{ count: number }> {
        const restored = ctx.hookState?.restoredEvent;
        this.revalidatePredecessors(restored?.id);
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'event',
                slug: restored?.slug,
                id: restored?.id
            });
        } catch (error) {
            EventService.revalidationLogger.warn(
                { error, entityType: 'event' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return result;
    }

    protected async _beforeSoftDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id);
        if (entity && ctx.hookState) {
            ctx.hookState.deletedEvent = { slug: entity.slug, id: entity.id };
        }
        return id;
    }

    protected async _afterSoftDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<{ count: number }> {
        const deleted = ctx.hookState?.deletedEvent;
        this.revalidatePredecessors(deleted?.id);
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'event',
                slug: deleted?.slug,
                id: deleted?.id
            });
        } catch (error) {
            EventService.revalidationLogger.warn(
                { error, entityType: 'event' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        return result;
    }

    protected async _beforeHardDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id);
        if (entity && ctx.hookState) {
            ctx.hookState.deletedEvent = { slug: entity.slug, id: entity.id };
            ctx.hookState.deletedEntityId = id;
        }
        // HOS-3086: looked up BEFORE the delete, because the FK's ON DELETE SET
        // NULL unlinks the predecessors and they could not be found after it.
        await schedulePredecessorRevalidation({ eventId: id, reader: this.successionReader });
        return id;
    }

    protected async _afterHardDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<EventHookState>
    ): Promise<{ count: number }> {
        const deleted = ctx.hookState?.deletedEvent;
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'event',
                slug: deleted?.slug,
                id: deleted?.id
            });
        } catch (error) {
            EventService.revalidationLogger.warn(
                { error, entityType: 'event' },
                'Revalidation scheduling failed (non-blocking)'
            );
        }
        // Best-effort Cloudinary cleanup after confirmed hard delete
        if (result.count > 0 && ctx.hookState?.deletedEntityId && this.mediaProvider) {
            const env = resolveEnvironment();
            const prefix = `hospeda/${env}/events/${ctx.hookState.deletedEntityId}/`;
            try {
                await this.mediaProvider.deleteByPrefix({ prefix });
            } catch (mediaError) {
                EventService.revalidationLogger.warn(
                    { error: mediaError, prefix },
                    '[media] Failed to clean up Cloudinary assets for event'
                );
            }
        }
        return result;
    }

    /**
     * Composes `media` from the relational `event_media` rows for a plain array
     * of events (HOS-390).
     *
     * `_afterList` / `_afterSearch` only cover `list()` and `search()`. The
     * public card feeds below (`getByAuthor`, `getByLocation`, `getByOrganizer`,
     * `getUpcoming`, `getByCategory`, `getFreeEvents`) read the model directly
     * and return their own paginated shape, so each has to compose explicitly —
     * otherwise those surfaces would render events with no photos while the
     * detail page shows them, which is exactly the half-migrated state the read
     * switch exists to avoid.
     */
    private composeMediaForItems(items: Event[], ctx?: ServiceContext): Promise<Event[]> {
        return attachComposedEventMediaList({
            items,
            mediaModel: this.eventMediaModel,
            tx: ctx?.tx
        });
    }

    /**
     * HOS-3086: purges the cached public pages of the editions whose chain
     * passes through `eventId`, whose 301-or-200 answer this change may flip.
     * Fire-and-forget; see {@link schedulePredecessorRevalidation}.
     */
    private revalidatePredecessors(eventId: string | undefined): void {
        if (!eventId) return;
        void schedulePredecessorRevalidation({ eventId, reader: this.successionReader });
    }

    // -----------------------------------------------------------------------
    // Media composition (HOS-390)
    // -----------------------------------------------------------------------
    //
    // Photos live in the relational `event_media` table, not in the
    // `events.media` JSONB blob, so every read path has to rebuild the `media`
    // shape consumers expect. These are the standard chokepoints:
    // `getById`/`getBySlug` go through `_afterGetByField`, `list()` and
    // `search()` through their own hooks, and `adminList` through
    // `_afterAdminList`, which delegates to `_afterList` by default.
    //
    // WITHOUT this wiring the relational rows are written but never read: the
    // author persists photos successfully and they appear nowhere.
    //
    // Composition is batched (`findByEvents`, one IN query) so a list page does
    // not go N+1.
    //
    // Videos are NOT composed from the table — they stay in the JSONB blob
    // (SPEC-204 D1) and `attachComposedEventMedia*` reads them from there.

    /**
     * Lifecycle hook: composes `media` from the relational `event_media` rows
     * for a single-entity read (HOS-390).
     */
    protected override async _afterGetByField(
        entity: Event | null,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<Event | null> {
        const composed = await attachComposedEventMedia({
            entity,
            mediaModel: this.eventMediaModel,
            tx: ctx?.tx
        });
        if (!composed) return composed;
        // HOS-3086: the published successor the public page answers 301 to.
        const [withSuccessor] = await attachPublishedSuccessors({
            items: [composed],
            reader: this.successionReader
        });
        return withSuccessor ?? composed;
    }

    /**
     * Lifecycle hook: composes `media` from the relational `event_media` rows
     * for every item of a paginated list result (HOS-390).
     */
    protected override async _afterList(
        result: PaginatedListOutput<Event>,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<Event>> {
        if (!result?.items) return result;
        const composed = await attachComposedEventMediaList({
            items: result.items,
            mediaModel: this.eventMediaModel,
            tx: ctx?.tx
        });
        // HOS-3086: lets the sitemap leave out superseded editions. No query
        // when no item names a successor.
        const items = await attachPublishedSuccessors({
            items: composed,
            reader: this.successionReader
        });
        return { ...result, items };
    }

    /**
     * Lifecycle hook: composes `media` from the relational `event_media` rows
     * for every item of a paginated search result (HOS-390).
     */
    protected override async _afterSearch(
        result: PaginatedListOutput<Event>,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<Event>> {
        if (!result?.items) return result;
        const composed = await attachComposedEventMediaList({
            items: result.items,
            mediaModel: this.eventMediaModel,
            tx: ctx?.tx
        });
        // HOS-3086: lets the sitemap leave out superseded editions. No query
        // when no item names a successor.
        const items = await attachPublishedSuccessors({
            items: composed,
            reader: this.successionReader
        });
        return { ...result, items };
    }

    /**
     * Executes admin search for events with JSONB date filters.
     *
     * Extracts date range filters (startDateAfter, startDateBefore, endDateAfter, endDateBefore)
     * from entity filters and converts them into raw SQL conditions against the JSONB `date` column.
     * The JSONB column uses `start` and `end` keys as defined by EventDateSchema.
     *
     * The base admin-list lifecycle composes media through `_afterAdminList`,
     * which delegates to `_afterList` (HOS-390).
     *
     * @param params - The assembled admin search parameters from the base class.
     * @returns A paginated list of events matching the criteria.
     */
    protected override async _executeAdminSearch(
        params: AdminSearchExecuteParams<EventEntityFilters>
    ): Promise<PaginatedListOutput<Event>> {
        const { entityFilters, ...rest } = params;
        const { startDateAfter, startDateBefore, endDateAfter, endDateBefore, ...simpleFilters } =
            entityFilters;

        const extraConditions: SQL[] = [
            ...(params.extraConditions ?? []),
            ...buildEventDateConditions({
                startDateAfter,
                startDateBefore,
                endDateAfter,
                endDateBefore
            })
        ];

        return super._executeAdminSearch({
            ...rest,
            entityFilters: simpleFilters,
            extraConditions
        });
    }

    /**
     * Resolves location IDs for a given destination UUID.
     *
     * Queries `event_locations` for all active (not soft-deleted) rows whose
     * `destination_id` matches the supplied UUID and returns their primary keys.
     * Returns `null` when `destinationId` is undefined (no filter needed) and
     * returns an empty array when the destination exists but has no locations.
     *
     * @param destinationId - The destination UUID to resolve, or undefined.
     * @returns Array of location UUIDs, or null when the filter should be skipped.
     */
    private async _resolveLocationIdsForDestination(
        destinationId: string | undefined
    ): Promise<string[] | null> {
        if (!destinationId) return null;

        const db = getDb();
        const rows = await db
            .select({ id: eventLocationsTable.id })
            .from(eventLocationsTable)
            .where(
                and(
                    eq(eventLocationsTable.destinationId, destinationId),
                    isNull(eventLocationsTable.deletedAt)
                )
            );

        return rows.map((row) => row.id);
    }

    /**
     * Executes the search for events.
     *
     * When `destinationId` is present it is resolved to a list of `event_location` IDs
     * via `event_locations.destination_id`, then applied as an `inArray` condition on
     * `events.location_id`. The field is stripped from the plain filter object so it
     * never leaks into the base `buildWhereClause` (which would look for a non-existent
     * column on the `events` table).
     *
     * @param params - The validated search parameters
     * @param _actor - The actor performing the search
     * @returns Paginated list of events matching the criteria
     */
    protected async _executeSearch(params: EventSearchInput, _actor: Actor, ctx: ServiceContext) {
        const {
            page: _page,
            pageSize: _pageSize,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            q,
            destinationId,
            startDateAfter,
            startDateBefore,
            endDateAfter,
            endDateBefore,
            isFree,
            minPrice,
            maxPrice,
            price,
            currency,
            // Default to TRUE: unpriced events are included unless the caller
            // explicitly opts out with `includeUnpriced=false`. This matches the
            // UI default (toggle ON by default in the composite price filter).
            includeUnpriced = true,
            ...filterParams
        } = params;

        const locationIds = await this._resolveLocationIdsForDestination(destinationId);

        // No locations exist for this destination — return empty result immediately.
        if (locationIds !== null && locationIds.length === 0) {
            return { items: [], total: 0 };
        }

        // Default behavior: hide events that have already started when the
        // caller provided NO date filter at all. If even one bound is set
        // (e.g. only `startDateBefore` — used by the "Pasados" chip), the
        // caller takes full control and the default does NOT apply.
        const effectiveStartDateAfter =
            !startDateAfter && !startDateBefore && !endDateAfter && !endDateBefore
                ? new Date()
                : startDateAfter;

        const additionalConditions: SQL[] = [
            ...buildEventDateConditions({
                startDateAfter: effectiveStartDateAfter,
                startDateBefore,
                endDateAfter,
                endDateBefore
            }),
            ...buildEventPriceConditions({
                isFree,
                minPrice,
                maxPrice,
                price,
                currency,
                includeUnpriced
            })
        ];
        if (locationIds !== null && locationIds.length > 0) {
            additionalConditions.push(inArray(eventTable.locationId, locationIds));
        }

        // Full-text search across the columns declared in getSearchableColumns().
        // BaseCrudRead applies this automatically for `list()` callers but the
        // `search()` path used by the public list route routes the `q` param
        // through `_executeSearch` instead — so we apply it here too.
        if (q && q.trim().length > 0) {
            const searchCondition = buildSearchCondition(
                q,
                this.getSearchableColumns(),
                this.model.getTable()
            );
            if (searchCondition) additionalConditions.push(searchCondition);
        }

        // BaseCrudRead.search strips page/pageSize/sortBy/sortOrder from params
        // before reaching this hook (SPEC-088) and re-publishes them via
        // ctx.pagination. Forward them explicitly so model receives the
        // caller-provided pagination + sort.
        //
        // Use findAllWithRelations so the public list endpoint returns
        // `organizer` and `location` expanded (declared in
        // getDefaultListRelations). Cards on the listing pages need them.
        //
        // KNOWN TRADE-OFF: EventModel.findAll has a custom override for the
        // synthetic `mostSaved` sort field (SPEC-098 T-052a). findAllWithRelations
        // does NOT inherit that override, so when sortBy === 'mostSaved' the
        // ordering falls back to the default (id DESC) instead of bookmark count.
        // Accept this regression to keep card relations consistent; a future
        // change can implement mostSaved at the findAllWithRelations layer.
        // The public read floor (HOS-374 §7.6.5) is applied LAST, on top of the
        // caller's filters, so no query parameter can widen the result set to
        // pending, private or archived events. `adminList` is a separate code
        // path (`_executeAdminSearch`) and deliberately does not get it.
        const searchResult = await this.model.findAllWithRelations(
            this.getCardListRelations(),
            applyPublicReadFloor(filterParams),
            {
                page: ctx.pagination?.page ?? 1,
                pageSize: ctx.pagination?.pageSize ?? 10,
                sortBy: ctx.pagination?.sortBy,
                sortOrder: ctx.pagination?.sortOrder
            },
            additionalConditions.length > 0 ? additionalConditions : undefined
        );
        return {
            ...searchResult,
            items: searchResult.items.map((event) => this.projectEventLocationCity(event))
        };
    }

    /**
     * Executes the count for events.
     *
     * Applies the same `destinationId` → `event_locations` resolution as `_executeSearch`
     * to ensure `search` and `count` return consistent totals.
     *
     * @param params - The validated search parameters
     * @param _actor - The actor performing the count
     * @returns Count of events matching the criteria
     */
    protected async _executeCount(params: EventSearchInput, _actor: Actor, _ctx: ServiceContext) {
        const {
            page: _page,
            pageSize: _pageSize,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            q,
            destinationId,
            startDateAfter,
            startDateBefore,
            endDateAfter,
            endDateBefore,
            isFree,
            minPrice,
            maxPrice,
            price,
            currency,
            includeUnpriced = true,
            ...filterParams
        } = params;

        const locationIds = await this._resolveLocationIdsForDestination(destinationId);

        // No locations exist for this destination — count is zero.
        if (locationIds !== null && locationIds.length === 0) {
            return { count: 0 };
        }

        // Default behavior: hide events that have already started when the
        // caller provided NO date filter at all. If even one bound is set
        // (e.g. only `startDateBefore` — used by the "Pasados" chip), the
        // caller takes full control and the default does NOT apply.
        const effectiveStartDateAfter =
            !startDateAfter && !startDateBefore && !endDateAfter && !endDateBefore
                ? new Date()
                : startDateAfter;

        const additionalConditions: SQL[] = [
            ...buildEventDateConditions({
                startDateAfter: effectiveStartDateAfter,
                startDateBefore,
                endDateAfter,
                endDateBefore
            }),
            ...buildEventPriceConditions({
                isFree,
                minPrice,
                maxPrice,
                price,
                currency,
                includeUnpriced
            })
        ];
        if (locationIds !== null && locationIds.length > 0) {
            additionalConditions.push(inArray(eventTable.locationId, locationIds));
        }

        // Full-text search across the columns declared in getSearchableColumns().
        // BaseCrudRead applies this automatically for `list()` callers but the
        // `search()` path used by the public list route routes the `q` param
        // through `_executeSearch` instead — so we apply it here too.
        if (q && q.trim().length > 0) {
            const searchCondition = buildSearchCondition(
                q,
                this.getSearchableColumns(),
                this.model.getTable()
            );
            if (searchCondition) additionalConditions.push(searchCondition);
        }

        // Mirror the `_executeSearch` public read floor so `total` stays
        // consistent with the items actually returned (HOS-374 §7.6.5).
        const count = await this.model.count(
            applyPublicReadFloor(filterParams),
            additionalConditions.length > 0 ? { additionalConditions } : undefined
        );
        return { count };
    }

    /**
     * Returns a paginated list of PUBLISHED events authored by a specific user.
     *
     * Its only caller is `GET /api/v1/public/events/author/{authorId}`, which
     * backs the public author page (HOS-375). It therefore goes through
     * {@link applyPublicReadFloor} and returns `APPROVED` + `PUBLIC` + `ACTIVE`
     * rows to everyone, regardless of the actor's permissions.
     *
     * It previously constrained `visibility` alone, and only for actors lacking
     * `EVENT_SOFT_DELETE_VIEW`. Both halves were wrong:
     *
     * - **`lifecycleState` was never filtered**, so a `DRAFT` or `ARCHIVED`
     *   event was published on the author page AND counted toward the page's
     *   indexability gate (§6.5), which decides whether Google is told the URL
     *   exists.
     * - **The permission branch poisoned the shared cache.** This route sits
     *   under a public cache key that carries no actor (see the
     *   `applyPublicReadFloor` docstring), so one privileged request would
     *   store unpublished events for every subsequent anonymous visitor.
     *
     * @param actor - Authenticated actor. Recorded for logging; it does not
     *   change which rows come back.
     * @param input - Search parameters (authorId, page, pageSize)
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Paginated list of published events
     * @throws ServiceError (FORBIDDEN) if actor is undefined
     */
    public async getByAuthor(
        actor: Actor,
        input: EventByAuthorInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PaginatedListOutput<Event>>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getByAuthor',
            input: { ...input, actor },
            schema: EventByAuthorInputSchema,
            ctx,
            execute: async (validatedInput, validatedActor, resolvedCtx) => {
                if (!validatedActor) {
                    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: no actor');
                }
                const filters: Record<string, unknown> = { authorId: validatedInput.authorId };
                const page = validatedInput.page ?? 1;
                const pageSize = validatedInput.pageSize ?? 20;
                try {
                    // Public read floor (HOS-374 §7.6.5), applied last so
                    // neither a caller-supplied filter nor an elevated
                    // permission widens a public read path to pending, private
                    // or archived events.
                    const result = await this.model.findAll(
                        applyPublicReadFloor(filters),
                        { page, pageSize },
                        undefined,
                        resolvedCtx.tx
                    );
                    if (!result?.items) return result;
                    return {
                        ...result,
                        items: await this.composeMediaForItems(result.items, resolvedCtx)
                    };
                } catch (err) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, (err as Error).message);
                }
            }
        });
    }

    /**
     * Returns a paginated list of PUBLISHED events at a specific location.
     *
     * Its only caller is `GET /api/v1/public/events/location/{locationId}`
     * (`cacheTTL: 60`, under the `/api/v1/public/events` prefix of
     * `PUBLIC_CACHE_ENDPOINTS`), so it goes through
     * {@link applyPublicReadFloor} and returns `APPROVED` + `PUBLIC` + `ACTIVE`
     * rows to everyone, regardless of the actor's permissions — see that helper's
     * docstring for why a public read cannot branch on the actor.
     *
     * It previously constrained `visibility` alone, and only for actors lacking
     * `EVENT_SOFT_DELETE_VIEW`. Both halves were wrong, exactly as in
     * {@link getByAuthor}: `lifecycleState` was never filtered (so a `DRAFT`
     * event whose `visibility` defaulted to `PUBLIC` was served to anonymous
     * callers unconditionally), and the permission branch let one privileged
     * request store unpublished events under the shared actorless cache entry.
     *
     * @param actor - Authenticated actor. Recorded for logging; it does not
     *   change which rows come back.
     * @param input - Search parameters (locationId, page, pageSize)
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Paginated list of published events
     * @throws ServiceError (UNAUTHORIZED) if actor is undefined
     */
    public async getByLocation(
        actor: Actor,
        input: EventByLocationInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PaginatedListOutput<Event>>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getByLocation',
            input: { ...input, actor },
            schema: EventByLocationInputSchema,
            ctx,
            execute: async (validatedInput, validatedActor, resolvedCtx) => {
                if (!validatedActor) {
                    throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Actor is required');
                }
                const filters: Record<string, unknown> = { locationId: validatedInput.locationId };
                const page = validatedInput.page ?? 1;
                const pageSize = validatedInput.pageSize ?? 20;
                try {
                    // Public read floor (HOS-374 §7.6.5), applied last so
                    // neither a caller-supplied filter nor an elevated
                    // permission widens a public read path to pending, private
                    // or archived events.
                    const result = await this.model.findAll(
                        applyPublicReadFloor(filters),
                        { page, pageSize },
                        undefined,
                        resolvedCtx.tx
                    );
                    if (!result?.items) return result;
                    return {
                        ...result,
                        items: await this.composeMediaForItems(result.items, resolvedCtx)
                    };
                } catch (err) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, (err as Error).message);
                }
            }
        });
    }

    /**
     * Returns a paginated list of PUBLISHED events organized by a specific
     * organizer.
     *
     * Its only caller is `GET /api/v1/public/events/organizer/{organizerId}`
     * (`cacheTTL: 60`, under the `/api/v1/public/events` prefix of
     * `PUBLIC_CACHE_ENDPOINTS`), so it goes through
     * {@link applyPublicReadFloor} and returns `APPROVED` + `PUBLIC` + `ACTIVE`
     * rows to everyone. Same two defects as {@link getByLocation}: no `lifecycleState`
     * constraint at all, and an actor-dependent `visibility` branch on a
     * response stored under an actorless cache key.
     *
     * @param actor - Authenticated actor. Recorded for logging; it does not
     *   change which rows come back.
     * @param input - Search parameters (organizerId, page, pageSize)
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Paginated list of published events
     * @throws ServiceError (UNAUTHORIZED) if actor is undefined
     */
    public async getByOrganizer(
        actor: Actor,
        input: EventByOrganizerInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PaginatedListOutput<Event>>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getByOrganizer',
            input: { ...input, actor },
            schema: EventByOrganizerInputSchema,
            ctx,
            execute: async (validatedInput, validatedActor, resolvedCtx) => {
                if (!validatedActor) {
                    throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Actor is required');
                }
                const filters: Record<string, unknown> = {
                    organizerId: validatedInput.organizerId
                };
                const page = validatedInput.page ?? 1;
                const pageSize = validatedInput.pageSize ?? 20;
                try {
                    // Public read floor (HOS-374 §7.6.5), applied last so
                    // neither a caller-supplied filter nor an elevated
                    // permission widens a public read path to pending, private
                    // or archived events.
                    const result = await this.model.findAll(
                        applyPublicReadFloor(filters),
                        { page, pageSize },
                        undefined,
                        resolvedCtx.tx
                    );
                    if (!result?.items) return result;
                    return {
                        ...result,
                        items: await this.composeMediaForItems(result.items, resolvedCtx)
                    };
                } catch (err) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, (err as Error).message);
                }
            }
        });
    }

    /**
     * Returns a paginated list of PUBLISHED upcoming events within a date range.
     *
     * Its only caller is `GET /api/v1/public/events/upcoming` (`cacheTTL: 60`,
     * under the `/api/v1/public/events` prefix of `PUBLIC_CACHE_ENDPOINTS`),
     * which also backs the home page's "next events" section, so it goes
     * through {@link applyPublicReadFloor} and returns `APPROVED` + `PUBLIC` +
     * `ACTIVE` rows to everyone. Same two defects as {@link getByLocation}: no
     * `lifecycleState` constraint at all, and an actor-dependent `visibility`
     * branch on a response stored under an actorless cache key.
     *
     * @param actor - Authenticated actor. Recorded for logging; it does not
     *   change which rows come back.
     * @param input - Search parameters (daysAhead, category, maxPrice, page,
     *   pageSize)
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Paginated list of published events
     * @throws ServiceError (UNAUTHORIZED) if actor is undefined
     */
    public async getUpcoming(
        actor: Actor,
        input: EventUpcomingInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PaginatedListOutput<Event>>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getUpcoming',
            input: { ...input, actor },
            schema: EventUpcomingInputSchema,
            ctx,
            execute: async (validatedInput, validatedActor, resolvedCtx) => {
                if (!validatedActor) {
                    throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Actor is required');
                }
                const filters: Record<string, unknown> = {};
                // Calculate the date range based on daysAhead
                const today = new Date();
                const futureDate = new Date();
                futureDate.setDate(today.getDate() + validatedInput.daysAhead);
                filters['date.start'] = {
                    $gte: today,
                    $lte: futureDate
                };

                // SPEC-095: city/country filters removed — geographic context now derives
                // from the eventLocation.destinationId FK. These input fields are kept on
                // UpcomingEventsSchema for backwards compatibility but are no longer used
                // server-side.

                // Add category filter if provided
                if (validatedInput.category) {
                    filters.category = validatedInput.category;
                }

                // Add price filter if provided
                if (validatedInput.maxPrice) {
                    filters['pricing.basePrice'] = { $lte: validatedInput.maxPrice };
                }
                const page = validatedInput.page ?? 1;
                const pageSize = validatedInput.pageSize ?? 20;
                try {
                    // Load relations (incl. nested location.destination) so home
                    // event cards can show the originating city (SPEC-095), then
                    // project location.destination → location.cityDestination.
                    const upcomingResult = await this.model.findAllWithRelations(
                        this.getCardListRelations(),
                        // Public read floor (HOS-374 §7.6.5), applied last.
                        applyPublicReadFloor(filters),
                        { page, pageSize },
                        undefined,
                        resolvedCtx.tx
                    );
                    return {
                        ...upcomingResult,
                        items: await this.composeMediaForItems(
                            upcomingResult.items.map((event) =>
                                this.projectEventLocationCity(event)
                            ),
                            resolvedCtx
                        )
                    };
                } catch (err) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, (err as Error).message);
                }
            }
        });
    }

    /**
     * Returns a summary of a specific event.
     * - Any authenticated actor can see public events.
     * - Only actors with EVENT_SOFT_DELETE_VIEW can see private/draft events.
     * - Uses homogeneous validation and error handling.
     * @param actor - Authenticated actor
     * @param input - Event id
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Event summary DTO
     * @throws ServiceError (UNAUTHORIZED) if actor is undefined
     * @throws ServiceError (NOT_FOUND) if event does not exist
     */
    public async getSummary(
        actor: Actor,
        input: EventSummaryInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<EventSummaryOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getSummary',
            input: { ...input, actor },
            schema: EventSummaryInputSchema,
            ctx,
            execute: async (validatedInput, validatedActor, resolvedCtx) => {
                if (!validatedActor) {
                    throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Actor is required');
                }
                let event: Event | null;
                try {
                    event = await this.model.findById(validatedInput.eventId, resolvedCtx.tx);
                } catch (err) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, (err as Error).message);
                }
                if (!event) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Event not found');
                }
                await this._canView(validatedActor, event);
                const summary = {
                    id: event.id,
                    slug: event.slug,
                    name: event.name,
                    summary: event.summary,
                    description: event.description,
                    category: event.category,
                    date: event.date,
                    pricing: event.pricing,
                    isFeatured: event.isFeatured,
                    createdAt: event.createdAt
                };
                return summary;
            }
        });
    }

    /**
     * Returns a paginated list of events by category.
     * - Any authenticated actor can see public events.
     * - Only actors with EVENT_SOFT_DELETE_VIEW can see private/draft events.
     * - Uses homogeneous validation and pagination logic.
     * @param actor - Authenticated actor
     * @param input - Search parameters (category, page, pageSize)
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Paginated list of events
     * @throws ServiceError (UNAUTHORIZED) if actor is undefined
     */
    public async getByCategory(
        actor: Actor,
        input: EventByCategoryInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PaginatedListOutput<Event>>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getByCategory',
            input: { ...input, actor },
            schema: EventByCategoryInputSchema,
            ctx,
            execute: async (validatedInput, validatedActor, resolvedCtx) => {
                if (!validatedActor) {
                    throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Actor is required');
                }
                const filters: Record<string, unknown> = { category: validatedInput.category };
                const page = validatedInput.page ?? 1;
                const pageSize = validatedInput.pageSize ?? 20;
                try {
                    // Public read floor (HOS-374 §7.6.5), applied last so
                    // neither a caller-supplied filter nor an elevated
                    // permission widens a public read path to pending, private
                    // or archived events.
                    const result = await this.model.findAll(
                        applyPublicReadFloor(filters),
                        { page, pageSize },
                        undefined,
                        resolvedCtx.tx
                    );
                    if (!result?.items) return result;
                    return {
                        ...result,
                        items: await this.composeMediaForItems(result.items, resolvedCtx)
                    };
                } catch (err) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, (err as Error).message);
                }
            }
        });
    }

    /**
     * Returns a paginated list of free events (pricing: undefined).
     * - Any authenticated actor can see public events.
     * - Only actors with EVENT_SOFT_DELETE_VIEW can see private/draft events.
     * - Uses homogeneous validation and pagination logic.
     * @param actor - Authenticated actor
     * @param input - Pagination parameters (page, pageSize)
     * @param ctx - Optional service context (transaction, hook state)
     * @returns Paginated list of free events
     * @throws ServiceError (UNAUTHORIZED) if actor is undefined
     */
    public async getFreeEvents(
        actor: Actor,
        input: EventFreeInput = { page: 1, pageSize: 20 },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PaginatedListOutput<Event>>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getFreeEvents',
            input: { ...input, actor },
            schema: EventFreeInputSchema,
            ctx,
            execute: async (validatedInput, validatedActor, resolvedCtx) => {
                if (!validatedActor) {
                    throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Actor is required');
                }
                const filters: Record<string, unknown> = { pricing: undefined };
                const page = validatedInput.page ?? 1;
                const pageSize = validatedInput.pageSize ?? 20;
                try {
                    // Public read floor (HOS-374 §7.6.5), applied last so
                    // neither a caller-supplied filter nor an elevated
                    // permission widens a public read path to pending, private
                    // or archived events.
                    const result = await this.model.findAll(
                        applyPublicReadFloor(filters),
                        { page, pageSize },
                        undefined,
                        resolvedCtx.tx
                    );
                    if (!result?.items) return result;
                    return {
                        ...result,
                        items: await this.composeMediaForItems(result.items, resolvedCtx)
                    };
                } catch (err) {
                    throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, (err as Error).message);
                }
            }
        });
    }

    /**
     * Applies a single state transition to one event.
     *
     * Shared tail of `moderate` / `setPublishState` / `setLifecycleState`
     * (HOS-374 §7.6.4): load the event, authorize against the loaded row, write
     * ONLY the field the caller owns, then revalidate the public page. Each
     * transition supplies its own `authorize` because the three are gated by
     * three different permissions, two of which have no author path at all.
     *
     * Writing one field per call is the point: it is what makes the permission
     * on each transition impossible to sidestep by bundling a second state
     * change into the same payload.
     *
     * `maskForeignRow` defaults to `false`, but every public transition
     * (`moderate`, `setPublishState`, `setLifecycleState`; HOS-1106) opts in, so
     * a caller probing an event they do not own gets 404 (HOS-706's
     * `maskForeignRowRefusal`) instead of a 403 that would confirm the id is
     * real. A refusal aimed at the actor's OWN event (they hold no
     * `EVENT_PUBLISH_OWN`, or requested a non-`APPROVED` verdict) stays 403 —
     * they already know the row exists.
     *
     * @param input - actor, event id, the patch to apply, and the authorization check
     * @param methodName - name reported to the service logger
     * @param ctx - optional service context for transaction propagation
     */
    private async _applyStateChange(
        input: {
            readonly actor: Actor;
            readonly id: string;
            readonly patch: Partial<Event>;
            readonly authorize: (actor: Actor, event: Event) => void;
            readonly maskForeignRow?: boolean;
        },
        methodName: string,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Event>> {
        const { actor, id, patch, authorize, maskForeignRow = false } = input;
        return this.runWithLoggingAndValidation({
            methodName,
            input: { actor, id },
            schema: z.object({ id: z.string().uuid() }),
            ctx,
            execute: async (validated, validatedActor, resolvedCtx) => {
                const existing = await this.model.findById(validated.id, resolvedCtx.tx);
                if (!existing) {
                    throw entityNotFoundError({ entityName: this.entityName });
                }

                if (maskForeignRow) {
                    await this._assertWritePermission({
                        actor: validatedActor,
                        entity: existing as Event,
                        entityName: this.entityName,
                        check: authorize
                    });
                } else {
                    authorize(validatedActor, existing as Event);
                }

                const updated = await this.model.update(
                    { id: validated.id },
                    patch as Partial<Event>,
                    resolvedCtx.tx
                );
                if (!updated) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Event not found after update: ${validated.id}`
                    );
                }

                // Every one of these transitions can flip the event in or out of
                // the public predicate (APPROVED + PUBLIC + ACTIVE), so the
                // cached page is stale either way. Best-effort: a revalidation
                // failure must not undo a committed state change.
                try {
                    getRevalidationService()?.scheduleRevalidation({
                        entityType: 'event',
                        slug: updated.slug,
                        id: updated.id
                    });
                } catch (error) {
                    EventService.revalidationLogger.warn(
                        { error, entityType: 'event' },
                        'Revalidation scheduling failed (non-blocking)'
                    );
                }
                // HOS-3086: publishing or hiding an edition flips its
                // predecessors between 301 and 200.
                this.revalidatePredecessors(updated.id);

                return updated as Event;
            }
        });
    }

    /**
     * Applies a moderation verdict to an event.
     *
     * Gated by `checkCanModerateEvent`, which accepts either
     * `EVENT_MODERATION_CHANGE` (any event, any verdict — the admin queue) or,
     * since HOS-1037, authorship plus `EVENT_PUBLISH_OWN` when the requested
     * verdict is `APPROVED` (the trusted-editor self-approve path). Touches
     * `moderationState` and nothing else — approving does not publish and
     * rejecting does not unpublish (HOS-374 §7.6.1). `maskForeignRow: true` so
     * a caller probing someone else's event gets 404, never a 403 that would
     * confirm the id is real.
     *
     * @param input - actor, event id, and the new moderation state
     * @param ctx - optional service context for transaction propagation
     * @returns The updated event or a service error
     */
    public async moderate(
        input: { readonly actor: Actor; readonly id: string } & ContentModerationChangeInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Event>> {
        return this._applyStateChange(
            {
                actor: input.actor,
                id: input.id,
                patch: { moderationState: input.moderationState },
                authorize: (actor, event) =>
                    checkCanModerateEvent(actor, event, input.moderationState),
                maskForeignRow: true
            },
            'moderate',
            ctx
        );
    }

    /**
     * Raises or lowers an event's publication.
     *
     * Gated by `EVENT_PUBLISH_TOGGLE` (any event) or `EVENT_PUBLISH_OWN` plus
     * authorship. Touches `visibility` only, so unpublishing keeps the approval
     * (§7.6.1).
     *
     * @param input - actor, event id, and the new visibility
     * @param ctx - optional service context for transaction propagation
     * @returns The updated event or a service error
     */
    public async setPublishState(
        input: { readonly actor: Actor; readonly id: string } & ContentPublishStateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Event>> {
        return this._applyStateChange(
            {
                actor: input.actor,
                id: input.id,
                patch: { visibility: input.visibility },
                authorize: (actor, event) => checkCanSetEventPublishState(actor, event),
                maskForeignRow: true
            },
            'setPublishState',
            ctx
        );
    }

    /**
     * Moves an event through its lifecycle (draft / active / archived).
     *
     * Gated by `EVENT_LIFECYCLE_CHANGE`.
     *
     * @param input - actor, event id, and the new lifecycle state
     * @param ctx - optional service context for transaction propagation
     * @returns The updated event or a service error
     */
    public async setLifecycleState(
        input: { readonly actor: Actor; readonly id: string } & ContentLifecycleStateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Event>> {
        return this._applyStateChange(
            {
                actor: input.actor,
                id: input.id,
                patch: { lifecycleState: input.lifecycleState },
                authorize: (actor) => checkCanSetEventLifecycleState(actor),
                maskForeignRow: true
            },
            'setLifecycleState',
            ctx
        );
    }
}
