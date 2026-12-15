/**
 * @fileoverview Admin read side of owner replies to venue and experience reviews
 * (HOS-2707): every read needs the vertical's own moderate permission.
 */
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    ExperienceReviewReplyAdminService,
    VenueReviewReplyAdminService
} from '../../../src/services/listingReview/listingReviewReplyAdmin.service';
import { ActorFactoryBuilder } from '../../factories/actorFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

const CASES = [
    {
        name: 'venue',
        Service: VenueReviewReplyAdminService,
        ok: PermissionEnum.VENUE_MODERATE_REVIEW,
        other: PermissionEnum.EXPERIENCE_MODERATE_REVIEW
    },
    {
        name: 'experience',
        Service: ExperienceReviewReplyAdminService,
        ok: PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
        other: PermissionEnum.VENUE_MODERATE_REVIEW
    }
] as const;

describe.each(CASES)('$name review reply admin service', ({ Service, ok, other }) => {
    const build = () => {
        const model = createModelMock();
        (model as unknown as Record<string, unknown>).findAdminList = vi.fn(async () => ({
            items: [],
            total: 0
        }));
        const service = new (
            Service as new (
                c: unknown,
                m: unknown
            ) => InstanceType<typeof Service>
        )({ logger: createLoggerMock() }, { model });
        return { service, model: model as unknown as { findAdminList: ReturnType<typeof vi.fn> } };
    };

    it('lists the queue for an actor holding the vertical permission', async () => {
        const { service, model } = build();
        const actor = new ActorFactoryBuilder().withPermissions([ok]).build();
        const result = await service.listForModeration({ actor, page: 2, pageSize: 5 });
        expect(result.error).toBeUndefined();
        expect(model.findAdminList.mock.calls[0]?.[0]).toMatchObject({ page: 2, pageSize: 5 });
    });

    it('refuses the other vertical permission and reads nothing', async () => {
        const { service, model } = build();
        const actor = new ActorFactoryBuilder().withPermissions([other]).build();
        const result = await service.listForModeration({ actor });
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(model.findAdminList).not.toHaveBeenCalled();
    });
});
