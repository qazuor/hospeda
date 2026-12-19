/**
 * HOS-3154: `DestinationService.search` and `count` back the PUBLIC destination
 * list (`GET /api/v1/public/destinations`), so they must apply the public read
 * floor (approved, public, active) and leave soft-deleted rows out, exactly
 * like the event and post public searches. Admin reads go through `adminList`
 * and are not affected.
 */
import type { DestinationModel } from '@repo/db';
import {
    DestinationTypeEnum,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    VisibilityEnum
} from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { DestinationService } from '../../../src/services/destination/destination.service';
import { PUBLIC_READ_FLOOR } from '../../../src/services/moderation/public-read-floor';
import { createActor } from '../../factories/actorFactory';
import { DestinationFactoryBuilder } from '../../factories/destinationFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

const ANCESTOR_ID = '11111111-1111-4111-8111-111111111111';

/** One department per hidden state, plus the public control. */
const HIDDEN_STATES = [
    { label: 'PENDING moderation', patch: { moderationState: ModerationStatusEnum.PENDING } },
    { label: 'PRIVATE visibility', patch: { visibility: VisibilityEnum.PRIVATE } },
    { label: 'DRAFT lifecycle', patch: { lifecycleState: LifecycleStatusEnum.DRAFT } },
    { label: 'INACTIVE lifecycle', patch: { lifecycleState: LifecycleStatusEnum.INACTIVE } },
    { label: 'soft-deleted', patch: { deletedAt: new Date('2026-12-01T00:00:00Z') } }
] as const;

const department = (id: string, patch: Record<string, unknown> = {}) => ({
    ...new DestinationFactoryBuilder().build(),
    id,
    destinationType: DestinationTypeEnum.DEPARTMENT,
    ...PUBLIC_READ_FLOOR,
    deletedAt: undefined,
    ...patch
});

describe('DestinationService public read floor (HOS-3154)', () => {
    let service: DestinationService;
    let model: ReturnType<typeof createModelMock>;
    const guest = createActor({ permissions: [] });

    beforeEach(() => {
        model = createModelMock();
        model.findAll = vi.fn().mockResolvedValue({ items: [], total: 0 });
        model.count = vi.fn().mockResolvedValue(0);
        model.findDescendants = vi.fn();
        service = new DestinationService(
            { logger: createLoggerMock() },
            model as unknown as DestinationModel
        );
    });

    it('search pins the floor and excludes soft-deleted rows in the model query', async () => {
        // Act
        await service.search(guest, {
            destinationType: DestinationTypeEnum.DEPARTMENT,
            page: 1,
            pageSize: 10
        });

        // Assert
        const [where] = (model.findAll as Mock).mock.calls[0] ?? [];
        expect(where).toEqual({
            destinationType: DestinationTypeEnum.DEPARTMENT,
            deletedAt: null,
            ...PUBLIC_READ_FLOOR
        });
    });

    it('search keeps the floor when a location filter adds SQL conditions', async () => {
        // Act
        await service.search(guest, { city: 'CDU', page: 1, pageSize: 10 });

        // Assert
        const [where, , conditions] = (model.findAll as Mock).mock.calls[0] ?? [];
        expect(where).toEqual({ deletedAt: null, ...PUBLIC_READ_FLOOR });
        expect(conditions).toHaveLength(1);
    });

    it('count pins the same floor so the total matches the items', async () => {
        // Act
        await service.count(guest, { isFeatured: true, page: 1, pageSize: 10 });

        // Assert
        const [where] = (model.count as Mock).mock.calls[0] ?? [];
        expect(where).toEqual({ isFeatured: true, deletedAt: null, ...PUBLIC_READ_FLOOR });
    });

    describe('ancestorId search', () => {
        it.each(HIDDEN_STATES)('leaves out a $label department', async ({ patch }) => {
            // Arrange
            const visible = department('visible-dept');
            const hidden = department('hidden-dept', patch);
            (model.findDescendants as Mock).mockResolvedValue([visible, hidden]);

            // Act
            const result = await service.search(guest, {
                ancestorId: ANCESTOR_ID,
                page: 1,
                pageSize: 10
            });

            // Assert
            expect(result.data?.items.map(({ id }) => id)).toEqual(['visible-dept']);
            expect(result.data?.total).toBe(1);
        });
    });
});
