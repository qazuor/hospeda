import {
    type DrizzleClient,
    ExperienceGuideModel,
    type ExperienceGuideRow,
    withTransaction
} from '@repo/db';
import {
    type AccommodationSpokenLanguage,
    EXPERIENCE_GUIDE_CAP,
    type ExperienceGuide,
    type ExperienceGuideCreate,
    ExperienceGuideCreateSchema,
    ExperienceGuideParamsSchema,
    type ExperienceGuidePatch,
    ExperienceGuidePatchSchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { z } from 'zod';
import { BaseCrudService } from '../../base/base.crud.service';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';

/** Commercial authorization adapter for creating and editing guides. */
export interface ExperienceGuideGate {
    enforce(input: { userId: string }): Promise<void>;
}

/** What a write leaves stale: pages to purge and a provider asset to delete. */
export interface ExperienceGuideSideEffects {
    readonly experienceIds: readonly string[];
    readonly stalePhotoPublicId: string | null;
}

type GuideInput = { actor: Actor; guideId: string };

/** Maps a stored guide to its owner-facing shape. */
export const guideProjection = ({
    id,
    name,
    photoUrl,
    languages
}: ExperienceGuideRow): ExperienceGuide => ({
    id,
    name,
    photoUrl,
    languages: languages as AccommodationSpokenLanguage[]
});

function assertSignedIn(actor: Actor): void {
    if (!actor.id || actor.id === '00000000-0000-4000-8000-000000000000') {
        throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Authentication required');
    }
}

/** Owner-scoped CRUD of the guide team. A foreign guide answers 404. */
export class ExperienceGuideService extends BaseCrudService<
    ExperienceGuideRow,
    ExperienceGuideModel,
    typeof ExperienceGuideCreateSchema,
    typeof ExperienceGuidePatchSchema,
    typeof ExperienceGuideParamsSchema
> {
    protected readonly createSchema = ExperienceGuideCreateSchema;
    protected readonly updateSchema = ExperienceGuidePatchSchema;
    protected readonly searchSchema = ExperienceGuideParamsSchema;

    constructor(
        config: ServiceConfig,
        private readonly gate: ExperienceGuideGate,
        protected readonly model = new ExperienceGuideModel()
    ) {
        super(config, 'experienceGuide');
    }

    // Generic CRUD is not an entry point: every operation is owner-scoped.
    protected getDefaultListRelations() {
        return {};
    }
    protected _canCreate(): never {
        return this.deny();
    }
    protected _canUpdate(): never {
        return this.deny();
    }
    protected _canSoftDelete(): never {
        return this.deny();
    }
    protected _canHardDelete(): never {
        return this.deny();
    }
    protected _canRestore(): never {
        return this.deny();
    }
    protected _canView(actor: Actor): void {
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_VIEW_ALL)) this.deny();
    }
    protected _canList(): never {
        return this.deny();
    }
    protected _canSearch(): never {
        return this.deny();
    }
    protected _canCount(): never {
        return this.deny();
    }
    protected _canUpdateVisibility(): never {
        return this.deny();
    }
    protected async _executeSearch(): Promise<never> {
        return this.deny();
    }
    protected async _executeCount(): Promise<never> {
        return this.deny();
    }
    protected override getSearchableColumns(): string[] {
        return [];
    }

    private deny(): never {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Guide operations require an owner scope'
        );
    }

    private async findOwned({
        actor,
        guideId,
        tx
    }: GuideInput & { tx?: DrizzleClient }): Promise<ExperienceGuideRow> {
        assertSignedIn(actor);
        const guide = await this.model.findOne(
            { id: guideId, ownerId: actor.id, deletedAt: null },
            tx
        );
        if (!guide) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                entityNotFoundError({ entityName: 'experienceGuide' }).message
            );
        }
        return guide;
    }

    /** The caller's team. */
    listOwn(input: { actor: Actor }): Promise<ServiceOutput<{ items: ExperienceGuide[] }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listOwn',
            input,
            schema: z.object({}),
            execute: async (_data, actor) => {
                assertSignedIn(actor);
                const rows = await this.model.listForOwner({ ownerId: actor.id });
                return { items: rows.map(guideProjection) };
            }
        });
    }

    /** Adds a guide, under the technical team cap. */
    createOwn(input: {
        actor: Actor;
        data: ExperienceGuideCreate;
    }): Promise<ServiceOutput<ExperienceGuide>> {
        return this.runWithLoggingAndValidation({
            methodName: 'createOwn',
            input,
            privateLogInput: {},
            schema: z.object({ data: this.createSchema }),
            execute: async ({ data }, actor) => {
                assertSignedIn(actor);
                await this.gate.enforce({ userId: actor.id });
                return withTransaction(async (tx) => {
                    await this.model.lockOwner({ ownerId: actor.id, tx });
                    const held = await this.model.countForOwner({ ownerId: actor.id, tx });
                    if (held >= EXPERIENCE_GUIDE_CAP) {
                        throw new ServiceError(
                            ServiceErrorCode.LIMIT_REACHED,
                            'Guide team is full',
                            { limit: EXPERIENCE_GUIDE_CAP }
                        );
                    }
                    const row = await this.model.create(
                        {
                            ...data,
                            ownerId: actor.id,
                            createdById: actor.id,
                            updatedById: actor.id
                        },
                        tx
                    );
                    return guideProjection(row);
                });
            }
        });
    }

    /** Edits name or languages. */
    patchOwn(
        input: GuideInput & { data: ExperienceGuidePatch }
    ): Promise<ServiceOutput<ExperienceGuide & ExperienceGuideSideEffects>> {
        return this.runWithLoggingAndValidation({
            methodName: 'patchOwn',
            input,
            privateLogInput: { guideId: input.guideId },
            schema: ExperienceGuideParamsSchema.extend({ data: this.updateSchema }),
            execute: async ({ guideId, data }, actor) => {
                await this.findOwned({ actor, guideId });
                await this.gate.enforce({ userId: actor.id });
                return this.write({ actor, guideId, data, stalePhotoPublicId: null });
            }
        });
    }

    /** Answers 404 or the plan refusal before the caller spends an upload. */
    assertCanEdit(input: GuideInput): Promise<ServiceOutput<{ allowed: true }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'assertCanEdit',
            input,
            schema: ExperienceGuideParamsSchema,
            execute: async ({ guideId }, actor) => {
                await this.findOwned({ actor, guideId });
                await this.gate.enforce({ userId: actor.id });
                return { allowed: true } as const;
            }
        });
    }

    /** Stores a freshly uploaded photo and reports the one it replaced. */
    setPhoto(
        input: GuideInput & { url: string; publicId: string }
    ): Promise<ServiceOutput<ExperienceGuide & ExperienceGuideSideEffects>> {
        return this.runWithLoggingAndValidation({
            methodName: 'setPhoto',
            input,
            privateLogInput: { guideId: input.guideId },
            schema: ExperienceGuideParamsSchema.extend({
                url: z.url(),
                publicId: z.string().min(1)
            }),
            execute: async ({ guideId, url, publicId }, actor) => {
                const current = await this.findOwned({ actor, guideId });
                return this.write({
                    actor,
                    guideId,
                    data: { photoUrl: url, photoPublicId: publicId },
                    stalePhotoPublicId: current.photoPublicId
                });
            }
        });
    }

    /** Clears the photo. Always allowed to the owner. */
    removePhoto(
        input: GuideInput
    ): Promise<ServiceOutput<ExperienceGuide & ExperienceGuideSideEffects>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removePhoto',
            input,
            schema: ExperienceGuideParamsSchema,
            execute: async ({ guideId }, actor) => {
                const current = await this.findOwned({ actor, guideId });
                return this.write({
                    actor,
                    guideId,
                    data: { photoUrl: null, photoPublicId: null },
                    stalePhotoPublicId: current.photoPublicId
                });
            }
        });
    }

    /** Soft deletes a guide; its departures are left without one. */
    deleteOwn(
        input: GuideInput
    ): Promise<ServiceOutput<{ deleted: true } & ExperienceGuideSideEffects>> {
        return this.runWithLoggingAndValidation({
            methodName: 'deleteOwn',
            input,
            schema: ExperienceGuideParamsSchema,
            execute: async ({ guideId }, actor) =>
                withTransaction(async (tx) => {
                    const current = await this.findOwned({ actor, guideId, tx });
                    const experienceIds = await this.model.listPublishedExperienceIds({
                        guideId,
                        tx
                    });
                    await this.model.unassign({ guideId, tx });
                    await this.model.softDelete({ id: guideId }, actor.id, tx);
                    return {
                        deleted: true as const,
                        experienceIds,
                        stalePhotoPublicId: current.photoPublicId
                    };
                })
        });
    }

    private async write({
        actor,
        guideId,
        data,
        stalePhotoPublicId
    }: GuideInput & {
        data: Partial<ExperienceGuideRow>;
        stalePhotoPublicId: string | null;
    }): Promise<ExperienceGuide & ExperienceGuideSideEffects> {
        const updated = await this.model.update(
            { id: guideId, ownerId: actor.id, deletedAt: null },
            { ...data, updatedById: actor.id, updatedAt: new Date() }
        );
        if (!updated) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                entityNotFoundError({ entityName: 'experienceGuide' }).message
            );
        }
        return {
            ...guideProjection(updated),
            experienceIds: await this.model.listPublishedExperienceIds({ guideId }),
            stalePhotoPublicId
        };
    }
}
