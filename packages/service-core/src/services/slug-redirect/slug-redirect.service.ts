import { EntitySlugHistoryModel } from '@repo/db';
import {
    ServiceErrorCode,
    SlugRedirectEntityTypeEnum,
    SlugRedirectResolveQuerySchema,
    type SlugRedirectResolveResponse
} from '@repo/schemas';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { AccommodationService } from '../accommodation/accommodation.service.js';
import { DestinationService } from '../destination/destination.service.js';
import { EventService } from '../event/event.service.js';
import { ExperienceService } from '../experience/experience.service.js';
import { PostService } from '../post/post.service.js';
import { VenueService } from '../venue/venue.service.js';

/**
 * The one read the resolver needs from each entity service: the generic
 * `getByField`, which runs the SAME `_beforeGetByField` + `_canView` pipeline as
 * the public `/slug/{slug}` detail routes (`getBySlug` / `getById` are thin
 * wrappers over it). Going through it is what keeps "is this entity public?"
 * defined in exactly one place per entity.
 */
export interface SlugAddressedEntityReader {
    getByField(
        actor: Actor,
        field: string,
        value: unknown,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ readonly id: string; readonly slug?: unknown } | null>>;
}

/** One reader per slug-addressed entity type. */
export type SlugAddressedEntityReaders = Readonly<
    Record<SlugRedirectEntityTypeEnum, SlugAddressedEntityReader>
>;

/** The history lookup the resolver needs (a subset of `EntitySlugHistoryModel`). */
export type SlugHistoryLookup = Pick<EntitySlugHistoryModel, 'findEntityIdByOldSlug'>;

/** Optional collaborators, injectable for tests. */
export interface SlugRedirectServiceDeps {
    readonly historyModel?: SlugHistoryLookup;
    readonly readers?: Partial<SlugAddressedEntityReaders>;
}

/**
 * Resolves a retired slug to the entity's CURRENT public slug (HOS-3080).
 *
 * Called by the public detail pages only after their own fetch came back
 * not-found. The rules, in order:
 *
 * 1. **A current public entity with that slug wins.** If the slug resolves to
 *    a visible entity today, there is nothing to redirect: the slug was retired
 *    by one entity and taken by another, and the page for the new owner is the
 *    right answer.
 * 2. **The history row names the entity, never the next slug.** The answer is
 *    always that entity's slug as it stands NOW, so a chain of renames
 *    `a → b → c` sends `a` straight to `c` — one hop.
 * 3. **Only to a public entity.** The target is read with the caller's
 *    (guest) actor through the same pipeline as the public detail route, so a
 *    draft, unpublished or deleted entity resolves to nothing and the old URL
 *    keeps answering 404.
 */
export class SlugRedirectService extends BaseService {
    static readonly ENTITY_NAME = 'slug_redirect';
    protected readonly entityName = SlugRedirectService.ENTITY_NAME;

    private readonly historyModel: SlugHistoryLookup;
    private readonly readerOverrides: Partial<SlugAddressedEntityReaders>;
    private readonly readerCache = new Map<SlugRedirectEntityTypeEnum, SlugAddressedEntityReader>();
    private readonly config: ServiceConfig;

    constructor(config: ServiceConfig, deps: SlugRedirectServiceDeps = {}) {
        super(config, SlugRedirectService.ENTITY_NAME);
        this.config = config;
        this.historyModel = deps.historyModel ?? new EntitySlugHistoryModel();
        this.readerOverrides = deps.readers ?? {};
    }

    /**
     * Resolves `slug` of `entityType` to the entity's current public slug.
     *
     * @param params.actor - The reading actor. Public callers MUST pass a guest
     *   actor: the answer is shared-cached under a key with no actor in it.
     * @param params.entityType - Which detail page asked.
     * @param params.slug - The slug that page could not find.
     * @param params.ctx - Optional service context.
     * @returns `{ currentSlug, entityId }` when the old URL should redirect, `null` when it
     *   should stay 404.
     */
    public async resolve({
        actor,
        entityType,
        slug,
        ctx
    }: {
        readonly actor: Actor;
        readonly entityType: SlugRedirectEntityTypeEnum;
        readonly slug: string;
        readonly ctx?: ServiceContext;
    }): Promise<ServiceOutput<SlugRedirectResolveResponse | null>> {
        return this.runWithLoggingAndValidation({
            methodName: 'resolve',
            input: { actor, entityType, slug },
            schema: SlugRedirectResolveQuerySchema,
            ctx,
            execute: async (validated, validatedActor) => {
                const reader = this.readerFor(validated.entityType);

                // Rule 1: the current owner of the slug wins.
                const current = await this.readPublic({
                    reader,
                    actor: validatedActor,
                    field: 'slug',
                    value: validated.slug,
                    ctx
                });
                if (current) return null;

                // Rule 2: the history names the entity, not the next link.
                const entityId = await this.historyModel.findEntityIdByOldSlug({
                    entityType: validated.entityType,
                    oldSlug: validated.slug,
                    ...(ctx?.tx === undefined ? {} : { tx: ctx.tx })
                });
                if (!entityId) return null;

                // Rule 3: only to a public entity.
                const target = await this.readPublic({
                    reader,
                    actor: validatedActor,
                    field: 'id',
                    value: entityId,
                    ctx
                });
                const currentSlug = target?.slug;
                if (typeof currentSlug !== 'string' || currentSlug.length === 0) return null;
                if (currentSlug === validated.slug) return null;

                return { currentSlug, entityId };
            }
        });
    }

    /**
     * Reads one entity through its public pipeline. Not-found and not-visible
     * both mean "no public entity"; anything else (a failing database) is
     * re-thrown so the caller sees an error rather than a silent 404.
     *
     * @returns The visible entity, or `null` when there is none.
     */
    private async readPublic({
        reader,
        actor,
        field,
        value,
        ctx
    }: {
        readonly reader: SlugAddressedEntityReader;
        readonly actor: Actor;
        readonly field: 'slug' | 'id';
        readonly value: string;
        readonly ctx?: ServiceContext;
    }): Promise<{ readonly id: string; readonly slug?: unknown } | null> {
        // Only the transaction is forwarded: each read gets its own hookState.
        // Inside a transaction the service THROWS its error instead of returning
        // it (`runWithLoggingAndValidation`), so both shapes are handled.
        try {
            const result = await reader.getByField(
                actor,
                field,
                value,
                ctx?.tx === undefined ? undefined : { tx: ctx.tx }
            );
            if (result.error) throw result.error;
            return result.data ?? null;
        } catch (error) {
            if (error instanceof ServiceError && isAbsenceError(error.code)) return null;
            throw error;
        }
    }

    /** Returns (and memoizes) the reader for one entity type. */
    private readerFor(entityType: SlugRedirectEntityTypeEnum): SlugAddressedEntityReader {
        const override = this.readerOverrides[entityType];
        if (override) return override;
        const cached = this.readerCache.get(entityType);
        if (cached) return cached;
        const created = createDefaultReader({ entityType, config: this.config });
        this.readerCache.set(entityType, created);
        return created;
    }
}

/** Error codes that mean "no visible entity", as opposed to a failure. */
function isAbsenceError(code: ServiceErrorCode): boolean {
    return (
        code === ServiceErrorCode.NOT_FOUND ||
        code === ServiceErrorCode.FORBIDDEN ||
        code === ServiceErrorCode.UNAUTHORIZED ||
        code === ServiceErrorCode.VALIDATION_ERROR
    );
}

/** Builds the production reader (the entity's own service) for one type. */
function createDefaultReader({
    entityType,
    config
}: {
    readonly entityType: SlugRedirectEntityTypeEnum;
    readonly config: ServiceConfig;
}): SlugAddressedEntityReader {
    switch (entityType) {
        case SlugRedirectEntityTypeEnum.ACCOMMODATION:
            return new AccommodationService(config);
        case SlugRedirectEntityTypeEnum.DESTINATION:
            return new DestinationService(config);
        case SlugRedirectEntityTypeEnum.EVENT:
            return new EventService(config);
        case SlugRedirectEntityTypeEnum.POST:
            return new PostService(config);
        case SlugRedirectEntityTypeEnum.VENUE:
            return new VenueService(config);
        case SlugRedirectEntityTypeEnum.EXPERIENCE:
            return new ExperienceService(config);
        default: {
            const exhaustive: never = entityType;
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                `Unsupported slug redirect entity type: ${String(exhaustive)}`
            );
        }
    }
}
