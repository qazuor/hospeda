/**
 * HOS-3080 — `BaseCrudWrite.update` records the retired slug of an opted-in
 * service, in the same transaction as the row update.
 *
 * Covers the generic mechanism once, with a minimal service. The six real
 * services only declare `slugHistoryEntityType`; their own update suites assert
 * the wiring (accommodation, destination, event).
 */

import type { BaseModel } from '@repo/db';
import type { ListRelationsConfig } from '@repo/schemas';
import { RoleEnum, SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { BaseCrudService } from '../../src/base/base.crud.service';
import { resolveRetiredSlug } from '../../src/base/base.crud.slug-history';
import type { Actor, DrizzleClient, PaginatedListOutput, ServiceConfig } from '../../src/types';
import { FAKE_SERVICE_TX } from '../helpers/owner-act-doubles';
import {
    FAKE_SLUG_HISTORY_TX,
    type SlugHistoryStub,
    stubSlugHistory
} from '../helpers/slug-history-doubles';

// The default transaction runner goes through `withServiceTransaction`; no DB here.
vi.mock('../../src/utils/transaction', async () => {
    const doubles = await import('../helpers/owner-act-doubles');
    return { withServiceTransaction: vi.fn(doubles.fakeWithServiceTransaction) };
});

/** The entity the minimal service manages. */
type SluggedEntity = {
    readonly id: string;
    readonly slug?: string;
    readonly name?: string;
    readonly deletedAt?: Date | null;
};

const createSchema = z.object({ name: z.string() });
const updateSchema = z.object({
    name: z.string().optional(),
    slug: z.string().optional()
});
const searchSchema = z.object({ q: z.string().optional() });

/** Spies for the model calls `update` makes. */
function createModel() {
    return {
        entityName: 'slugged_entity',
        findById: vi.fn<(id: string) => Promise<SluggedEntity | null>>(),
        update: vi.fn<
            (
                where: Record<string, unknown>,
                payload: Partial<SluggedEntity>,
                tx?: DrizzleClient
            ) => Promise<SluggedEntity | null>
        >(),
        getTable: vi.fn(() => ({ __table: 'slugged' }))
    };
}
type SpyModel = ReturnType<typeof createModel>;

class SluggedService extends BaseCrudService<
    SluggedEntity,
    BaseModel<SluggedEntity>,
    typeof createSchema,
    typeof updateSchema,
    typeof searchSchema
> {
    protected readonly model: BaseModel<SluggedEntity>;
    protected readonly createSchema = createSchema;
    protected readonly updateSchema = updateSchema;
    protected readonly searchSchema = searchSchema;

    constructor(model: SpyModel) {
        super({ logger: undefined } as unknown as ServiceConfig, 'slugged_entity');
        // The spies cover every model call `update` makes.
        this.model = model as unknown as BaseModel<SluggedEntity>;
    }

    protected getDefaultListRelations(): ListRelationsConfig {
        return {};
    }

    protected _canCreate(): void {}
    protected _canUpdate(): void {}
    protected _canSoftDelete(): void {}
    protected _canHardDelete(): void {}
    protected _canRestore(): void {}
    protected _canView(): void {}
    protected _canList(): void {}
    protected _canSearch(): void {}
    protected _canCount(): void {}
    protected _canUpdateVisibility(): void {}
    protected async _executeSearch(): Promise<PaginatedListOutput<SluggedEntity>> {
        return { items: [], total: 0 };
    }
    protected async _executeCount(): Promise<{ count: number }> {
        return { count: 0 };
    }
}

/** Same service, opted in to slug history the way the six real ones are. */
class OptedInService extends SluggedService {
    protected override readonly slugHistoryEntityType = SlugRedirectEntityTypeEnum.POST;
}

const ACTOR: Actor = {
    id: '11111111-1111-4111-8111-111111111111',
    roles: [RoleEnum.ADMIN],
    permissions: []
};
const ENTITY_ID = '22222222-2222-4222-8222-222222222222';
const CALLER_TX = { __callerTx: true } as unknown as DrizzleClient;

describe('BaseCrudWrite.update — retired slug recording (HOS-3080)', () => {
    let model: SpyModel;
    let service: OptedInService;
    let slugHistory: SlugHistoryStub;

    beforeEach(() => {
        vi.clearAllMocks();
        model = createModel();
        service = new OptedInService(model);
        slugHistory = stubSlugHistory({ service });
        model.findById.mockResolvedValue({ id: ENTITY_ID, slug: 'old-slug', deletedAt: null });
        model.update.mockImplementation(async (_where, payload) => ({
            id: ENTITY_ID,
            slug: 'old-slug',
            ...payload
        }));
    });

    it('records the previous slug inside a transaction it opens when the caller gave none', async () => {
        // Act
        const result = await service.update(ACTOR, ENTITY_ID, { slug: 'new-slug' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(result.data?.slug).toBe('new-slug');
        expect(slugHistory.runSlugChangeInTransaction).toHaveBeenCalledTimes(1);
        expect(model.update.mock.calls[0]?.[2]).toBe(FAKE_SLUG_HISTORY_TX);
        expect(slugHistory.recordRetiredSlug).toHaveBeenCalledWith({
            entityType: SlugRedirectEntityTypeEnum.POST,
            entityId: ENTITY_ID,
            oldSlug: 'old-slug',
            tx: FAKE_SLUG_HISTORY_TX
        });
    });

    it('joins the caller transaction instead of opening its own', async () => {
        // Act
        await service.update(ACTOR, ENTITY_ID, { slug: 'new-slug' }, { tx: CALLER_TX });

        // Assert
        expect(slugHistory.runSlugChangeInTransaction).not.toHaveBeenCalled();
        expect(model.update.mock.calls[0]?.[2]).toBe(CALLER_TX);
        expect(slugHistory.recordRetiredSlug).toHaveBeenCalledWith(
            expect.objectContaining({ oldSlug: 'old-slug', tx: CALLER_TX })
        );
    });

    it('records nothing, and opens no transaction, when the payload carries no slug', async () => {
        // Act
        const result = await service.update(ACTOR, ENTITY_ID, { name: 'Renamed' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(slugHistory.lockCurrentSlug).not.toHaveBeenCalled();
        expect(slugHistory.recordRetiredSlug).not.toHaveBeenCalled();
        expect(slugHistory.runSlugChangeInTransaction).not.toHaveBeenCalled();
        expect(model.update.mock.calls[0]?.[2]).toBeUndefined();
    });

    it('records nothing when the payload repeats the slug the locked row holds', async () => {
        // Act
        const result = await service.update(ACTOR, ENTITY_ID, { slug: 'old-slug' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(slugHistory.lockCurrentSlug).toHaveBeenCalledTimes(1);
        expect(slugHistory.recordRetiredSlug).not.toHaveBeenCalled();
    });

    it('records the slug read under the row lock, not the one read before (concurrent rename)', async () => {
        // Arrange — validation read `old-slug`, but a concurrent rename committed
        // `mid-slug` before this write took the row lock.
        slugHistory.lockCurrentSlug.mockResolvedValue('mid-slug');

        // Act
        await service.update(ACTOR, ENTITY_ID, { slug: 'new-slug' });

        // Assert
        expect(slugHistory.lockCurrentSlug).toHaveBeenCalledWith({
            id: ENTITY_ID,
            tx: FAKE_SLUG_HISTORY_TX
        });
        expect(slugHistory.lockCurrentSlug.mock.invocationCallOrder[0]).toBeLessThan(
            model.update.mock.invocationCallOrder[0] ?? 0
        );
        expect(slugHistory.recordRetiredSlug).toHaveBeenCalledWith(
            expect.objectContaining({ oldSlug: 'mid-slug' })
        );
    });

    it('records nothing when the row update wrote nothing', async () => {
        // Arrange
        model.update.mockResolvedValue(null);

        // Act
        await service.update(ACTOR, ENTITY_ID, { slug: 'new-slug' });

        // Assert
        expect(slugHistory.recordRetiredSlug).not.toHaveBeenCalled();
    });

    it('fails the update when the record cannot be written, so the rename rolls back', async () => {
        // Arrange
        slugHistory.recordRetiredSlug.mockRejectedValue(new Error('insert failed'));

        // Act
        const result = await service.update(ACTOR, ENTITY_ID, { slug: 'new-slug' });

        // Assert
        expect(result.data).toBeUndefined();
        expect(result.error).toBeDefined();
    });

    it('opens the transaction through withServiceTransaction by default', async () => {
        // Arrange — only the model seam is replaced; the real runner is kept.
        const real = new OptedInService(model);
        const recordRetiredSlug = vi.fn().mockResolvedValue(undefined);
        const lockCurrentSlug = vi.fn().mockResolvedValue('old-slug');
        Object.assign(real, {
            _getSlugHistoryModel: () => ({ recordRetiredSlug, lockCurrentSlug })
        });

        // Act
        const result = await real.update(ACTOR, ENTITY_ID, { slug: 'new-slug' });

        // Assert
        expect(result.error).toBeUndefined();
        expect(model.update.mock.calls[0]?.[2]).toBe(FAKE_SERVICE_TX);
        expect(recordRetiredSlug).toHaveBeenCalledWith(
            expect.objectContaining({ oldSlug: 'old-slug', tx: FAKE_SERVICE_TX })
        );
    });

    it('records nothing for a service that did not opt in', async () => {
        // Arrange
        const plain = new SluggedService(model);
        const plainHistory = stubSlugHistory({ service: plain });

        // Act
        await plain.update(ACTOR, ENTITY_ID, { slug: 'new-slug' });

        // Assert
        expect(plainHistory.recordRetiredSlug).not.toHaveBeenCalled();
        expect(plainHistory.runSlugChangeInTransaction).not.toHaveBeenCalled();
    });
});

describe('resolveRetiredSlug (HOS-3080)', () => {
    const previous = { id: ENTITY_ID, slug: 'old-slug' };

    it('returns the previous slug when the payload changes it', () => {
        expect(
            resolveRetiredSlug({
                entityType: SlugRedirectEntityTypeEnum.VENUE,
                previous,
                payload: { slug: 'new-slug' }
            })
        ).toEqual({
            entityType: SlugRedirectEntityTypeEnum.VENUE,
            entityId: ENTITY_ID,
            oldSlug: 'old-slug'
        });
    });

    it.each([
        ['no entity type', undefined, previous, { slug: 'new-slug' }],
        ['no slug in the payload', SlugRedirectEntityTypeEnum.VENUE, previous, {}],
        ['an empty payload slug', SlugRedirectEntityTypeEnum.VENUE, previous, { slug: '' }],
        ['the same slug', SlugRedirectEntityTypeEnum.VENUE, previous, { slug: 'old-slug' }],
        [
            'a previous row without a slug',
            SlugRedirectEntityTypeEnum.VENUE,
            { id: ENTITY_ID },
            { slug: 'new-slug' }
        ]
    ])('returns null for %s', (_label, entityType, prev, payload) => {
        expect(resolveRetiredSlug({ entityType, previous: prev, payload })).toBeNull();
    });
});
