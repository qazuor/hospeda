/**
 * SlugRedirectService.resolve (HOS-3080).
 *
 * The entity readers and the history lookup are doubles: the resolver's job is
 * the ORDER of the rules (current owner wins, history names the entity, only a
 * public target), not the visibility pipeline each service already tests.
 */
import { RoleEnum, ServiceErrorCode, SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import {
    type SlugAddressedEntityReader,
    SlugRedirectService
} from '../../../src/services/slug-redirect/slug-redirect.service';
import { type Actor, ServiceError } from '../../../src/types';

const GUEST: Actor = {
    id: '00000000-0000-4000-8000-000000000000',
    roles: [RoleEnum.GUEST],
    permissions: []
};
const ENTITY_ID = '33333333-3333-4333-8333-333333333333';
const notFound = () => ({ error: new ServiceError(ServiceErrorCode.NOT_FOUND, 'not found') });

/**
 * An in-memory entity table behind the reader double: `byField('slug', x)` and
 * `byField('id', x)` answer from `rows`, and only `public` rows are visible.
 */
function buildReader(rows: ReadonlyArray<{ id: string; slug: string; public: boolean }>) {
    const getByField: Mock = vi.fn(async (_actor: Actor, field: string, value: unknown) => {
        const row = rows.find((r) => (field === 'id' ? r.id : r.slug) === value);
        if (!row) return notFound();
        if (!row.public) {
            return { error: new ServiceError(ServiceErrorCode.FORBIDDEN, 'not visible') };
        }
        return { data: { id: row.id, slug: row.slug } };
    });
    return { getByField } as SlugAddressedEntityReader & { getByField: Mock };
}

/** History double over a plain map of `${type}:${oldSlug}` → entity id. */
function buildHistory(entries: Readonly<Record<string, string>>) {
    return {
        findEntityIdByOldSlug: vi.fn(
            async ({ entityType, oldSlug }: { entityType: string; oldSlug: string }) =>
                entries[`${entityType}:${oldSlug}`] ?? null
        )
    };
}

describe('SlugRedirectService.resolve', () => {
    let history: ReturnType<typeof buildHistory>;

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('resolves a retired slug to the entity current slug', async () => {
        // Arrange
        const reader = buildReader([{ id: ENTITY_ID, slug: 'new-slug', public: true }]);
        history = buildHistory({ 'post:old-slug': ENTITY_ID });
        const service = new SlugRedirectService(
            {},
            { historyModel: history, readers: { [SlugRedirectEntityTypeEnum.POST]: reader } }
        );

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.POST,
            slug: 'old-slug'
        });

        // Assert
        expect(result.error).toBeUndefined();
        expect(result.data).toEqual({ currentSlug: 'new-slug', entityId: ENTITY_ID });
        expect(reader.getByField).toHaveBeenCalledWith(GUEST, 'id', ENTITY_ID, undefined);
    });

    it('resolves a chain a → b → c straight to c in one hop (regression)', async () => {
        // Arrange — the entity was renamed twice; both retired slugs name it.
        const reader = buildReader([{ id: ENTITY_ID, slug: 'c', public: true }]);
        history = buildHistory({ 'accommodation:a': ENTITY_ID, 'accommodation:b': ENTITY_ID });
        const service = new SlugRedirectService(
            {},
            {
                historyModel: history,
                readers: { [SlugRedirectEntityTypeEnum.ACCOMMODATION]: reader }
            }
        );

        // Act
        const fromA = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.ACCOMMODATION,
            slug: 'a'
        });
        const fromB = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.ACCOMMODATION,
            slug: 'b'
        });

        // Assert
        expect(fromA.data).toEqual({ currentSlug: 'c', entityId: ENTITY_ID });
        expect(fromB.data).toEqual({ currentSlug: 'c', entityId: ENTITY_ID });
    });

    it('does not redirect when a current public entity owns the slug (collision)', async () => {
        // Arrange — X retired `shared`, then Y took it.
        const otherId = '44444444-4444-4444-8444-444444444444';
        const reader = buildReader([
            { id: ENTITY_ID, slug: 'x-renamed', public: true },
            { id: otherId, slug: 'shared', public: true }
        ]);
        history = buildHistory({ 'event:shared': ENTITY_ID });
        const service = new SlugRedirectService(
            {},
            { historyModel: history, readers: { [SlugRedirectEntityTypeEnum.EVENT]: reader } }
        );

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.EVENT,
            slug: 'shared'
        });

        // Assert
        expect(result.data).toBeNull();
        expect(history.findEntityIdByOldSlug).not.toHaveBeenCalled();
    });

    it('returns null for a slug that was never retired', async () => {
        // Arrange
        const reader = buildReader([]);
        history = buildHistory({});
        const service = new SlugRedirectService(
            {},
            { historyModel: history, readers: { [SlugRedirectEntityTypeEnum.VENUE]: reader } }
        );

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.VENUE,
            slug: 'never-existed'
        });

        // Assert
        expect(result.error).toBeUndefined();
        expect(result.data).toBeNull();
    });

    it('returns null when the entity behind the retired slug is not public', async () => {
        // Arrange
        const reader = buildReader([{ id: ENTITY_ID, slug: 'draft-now', public: false }]);
        history = buildHistory({ 'experience:old': ENTITY_ID });
        const service = new SlugRedirectService(
            {},
            {
                historyModel: history,
                readers: { [SlugRedirectEntityTypeEnum.EXPERIENCE]: reader }
            }
        );

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.EXPERIENCE,
            slug: 'old'
        });

        // Assert
        expect(result.data).toBeNull();
    });

    it('returns null when the entity was deleted after retiring the slug', async () => {
        // Arrange
        const reader = buildReader([]);
        history = buildHistory({ 'destination:old': ENTITY_ID });
        const service = new SlugRedirectService(
            {},
            {
                historyModel: history,
                readers: { [SlugRedirectEntityTypeEnum.DESTINATION]: reader }
            }
        );

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.DESTINATION,
            slug: 'old'
        });

        // Assert
        expect(result.data).toBeNull();
    });

    it('never answers with the slug it was asked about (no self-redirect)', async () => {
        // Arrange — a hidden entity holds the slug; history points at it too.
        const reader = {
            getByField: vi
                .fn()
                .mockResolvedValueOnce(notFound())
                .mockResolvedValueOnce({ data: { id: ENTITY_ID, slug: 'same' } })
        };
        history = buildHistory({ 'post:same': ENTITY_ID });
        const service = new SlugRedirectService(
            {},
            { historyModel: history, readers: { [SlugRedirectEntityTypeEnum.POST]: reader } }
        );

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.POST,
            slug: 'same'
        });

        // Assert
        expect(result.data).toBeNull();
    });

    it('forwards the caller transaction and absorbs a not-found THROWN inside it', async () => {
        // Arrange — inside a transaction the services throw instead of returning.
        const tx = { __tx: true } as never;
        const reader = {
            getByField: vi
                .fn()
                .mockRejectedValueOnce(new ServiceError(ServiceErrorCode.NOT_FOUND, 'nope'))
                .mockResolvedValueOnce({ data: { id: ENTITY_ID, slug: 'new-slug' } })
        };
        const findEntityIdByOldSlug = vi.fn().mockResolvedValue(ENTITY_ID);
        const service = new SlugRedirectService(
            {},
            {
                historyModel: { findEntityIdByOldSlug },
                readers: { [SlugRedirectEntityTypeEnum.POST]: reader }
            }
        );

        // Act
        const result = await service
            .resolve({
                actor: GUEST,
                entityType: SlugRedirectEntityTypeEnum.POST,
                slug: 'old-slug',
                ctx: { tx }
            })
            .catch((error: unknown) => ({ thrown: error }));

        // Assert
        expect(result).toEqual({ data: { currentSlug: 'new-slug', entityId: ENTITY_ID } });
        expect(reader.getByField).toHaveBeenNthCalledWith(1, GUEST, 'slug', 'old-slug', { tx });
        expect(findEntityIdByOldSlug).toHaveBeenCalledWith(expect.objectContaining({ tx }));
    });

    it('surfaces a reader failure instead of answering 404', async () => {
        // Arrange
        const reader = {
            getByField: vi.fn().mockResolvedValue({
                error: new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'db down')
            })
        };
        history = buildHistory({});
        const service = new SlugRedirectService(
            {},
            { historyModel: history, readers: { [SlugRedirectEntityTypeEnum.POST]: reader } }
        );

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: SlugRedirectEntityTypeEnum.POST,
            slug: 'x'
        });

        // Assert
        expect(result.data).toBeUndefined();
        expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
    });

    it('rejects an unknown entity type as a validation error', async () => {
        // Arrange
        const service = new SlugRedirectService({}, { historyModel: buildHistory({}) });

        // Act
        const result = await service.resolve({
            actor: GUEST,
            entityType: 'partner' as SlugRedirectEntityTypeEnum,
            slug: 'x'
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });
});
