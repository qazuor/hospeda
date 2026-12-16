/**
 * HOS-2705: the experience promotion service and its create-request translation.
 */
import type { OwnerPromotion } from '@repo/schemas';
import {
    LifecycleStatusEnum,
    OwnerPromotionDiscountTypeEnum,
    PermissionEnum,
    ServiceErrorCode,
    TouristAudienceEnum
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as revalidation from '../../../src/services/listing/listing-revalidation';
import {
    buildExperienceCreateInput,
    ExperiencePromotionService
} from '../../../src/services/owner-promotion/ownerPromotion.experience';
import { ServiceError } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createMockOwnerPromotion } from '../../factories/ownerPromotionFactory';
import { getMockId } from '../../factories/utilsFactory';

const OWNER = getMockId('user', 'experience-owner');
const STRANGER = getMockId('user', 'experience-stranger');
const EXPERIENCE = getMockId('accommodation', 'the-experience');
const PROMOTION = getMockId('ownerPromotion', 'experience-promo');
const FROM = new Date('2026-12-01T00:00:00.000Z');
const UNTIL = new Date('2026-12-31T00:00:00.000Z');

const experience = {
    id: EXPERIENCE,
    ownerId: OWNER,
    slug: 'paseo-en-kayak',
    destinationId: null,
    publicationStatus: 'PUBLISHED',
    deletedAt: null
};

function stored(overrides: Partial<OwnerPromotion> = {}): OwnerPromotion {
    return createMockOwnerPromotion({
        id: PROMOTION,
        ownerId: OWNER,
        entityType: 'experience',
        entityId: EXPERIENCE,
        accommodationId: null,
        minNights: null,
        maxRedemptions: null,
        discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
        discountValue: 20,
        description: null,
        validFrom: FROM,
        validUntil: UNTIL,
        ...overrides
    } as Partial<OwnerPromotion>);
}

const createRequest = {
    title: 't',
    discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
    discountValue: 10,
    validFrom: FROM,
    touristAudience: TouristAudienceEnum.PLUS
} as const;

describe('buildExperienceCreateInput', () => {
    it('the owner and the target come from the experience, never the body', () => {
        // Act
        const input = buildExperienceCreateInput({ experience, request: createRequest });

        // Assert
        expect(input).toMatchObject({
            ownerId: OWNER,
            entityType: 'experience',
            entityId: EXPERIENCE,
            accommodationId: null,
            minNights: null,
            maxRedemptions: null,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            discountValue: 10
        });
        expect(input).not.toHaveProperty('windowWeekdays');
    });

    it('a special_offer keeps its text in description and a discountValue of 0', () => {
        // Act
        const input = buildExperienceCreateInput({
            experience,
            request: {
                title: '2x1',
                discountType: OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER,
                specialOfferText: 'Segundo kayak gratis',
                validFrom: FROM,
                touristAudience: TouristAudienceEnum.VIP
            }
        });

        // Assert
        expect(input.description).toBe('Segundo kayak gratis');
        expect(input.discountValue).toBe(0);
        expect(input.touristAudience).toBe(TouristAudienceEnum.VIP);
    });
});

describe('ExperiencePromotionService', () => {
    let promotions: {
        create: ReturnType<typeof vi.fn>;
        update: ReturnType<typeof vi.fn>;
        softDelete: ReturnType<typeof vi.fn>;
    };
    let model: {
        findByExperience: ReturnType<typeof vi.fn>;
        countActiveForExperienceOwner: ReturnType<typeof vi.fn>;
        findOneOfExperience: ReturnType<typeof vi.fn>;
    };
    let experienceModel: { findById: ReturnType<typeof vi.fn> };
    let service: ExperiencePromotionService;
    let revalidate: ReturnType<typeof vi.spyOn>;
    const actor = createActor({ id: OWNER, permissions: [] });
    const listed = stored();

    beforeEach(() => {
        vi.clearAllMocks();
        promotions = {
            create: vi.fn().mockResolvedValue({ data: stored() }),
            update: vi.fn().mockResolvedValue({ data: stored() }),
            softDelete: vi.fn().mockResolvedValue({ data: { count: 1 } })
        };
        model = {
            findByExperience: vi.fn().mockResolvedValue([listed]),
            countActiveForExperienceOwner: vi.fn().mockResolvedValue(3),
            findOneOfExperience: vi.fn().mockResolvedValue(stored())
        };
        experienceModel = { findById: vi.fn().mockResolvedValue(experience) };
        revalidate = vi.spyOn(revalidation, 'scheduleListingRevalidation').mockResolvedValue();
        service = new ExperiencePromotionService({
            promotionService: promotions as never,
            model: model as never,
            experienceModel: experienceModel as never
        });
    });

    it('an experience of somebody else is a 404 on every operation, never a 403', async () => {
        // Arrange
        experienceModel.findById.mockResolvedValue({ ...experience, ownerId: STRANGER });

        // Act
        const results = await Promise.all([
            service.create({ actor, experienceId: EXPERIENCE, request: createRequest }),
            service.update({
                actor,
                experienceId: EXPERIENCE,
                promotionId: PROMOTION,
                request: {}
            }),
            service.softDelete({ actor, experienceId: EXPERIENCE, promotionId: PROMOTION })
        ]);

        // Assert
        for (const result of results) {
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        }
        expect(promotions.create).not.toHaveBeenCalled();
        expect(promotions.update).not.toHaveBeenCalled();
        expect(promotions.softDelete).not.toHaveBeenCalled();
    });

    it('a promotion that does not hang from this experience is a 404', async () => {
        // Arrange
        model.findOneOfExperience.mockResolvedValue(null);

        // Act
        const updated = await service.update({
            actor,
            experienceId: EXPERIENCE,
            promotionId: PROMOTION,
            request: { title: 'x' }
        });
        const deleted = await service.softDelete({
            actor,
            experienceId: EXPERIENCE,
            promotionId: PROMOTION
        });

        // Assert
        expect(updated.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(deleted.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(model.findOneOfExperience).toHaveBeenCalledWith({
            promotionId: PROMOTION,
            experienceId: EXPERIENCE
        });
    });

    it('a promotion of another owner on the same experience is a 404', async () => {
        // Arrange
        model.findOneOfExperience.mockResolvedValue(stored({ ownerId: STRANGER }));

        // Act
        const result = await service.softDelete({
            actor,
            experienceId: EXPERIENCE,
            promotionId: PROMOTION
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(promotions.softDelete).not.toHaveBeenCalled();
    });

    it('every write schedules the revalidation of the experience', async () => {
        // Act
        await service.create({ actor, experienceId: EXPERIENCE, request: createRequest });
        await service.update({
            actor,
            experienceId: EXPERIENCE,
            promotionId: PROMOTION,
            request: { title: 'n' }
        });
        await service.softDelete({ actor, experienceId: EXPERIENCE, promotionId: PROMOTION });

        // Assert
        expect(revalidate).toHaveBeenCalledTimes(3);
        expect(revalidate).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'experience', entity: experience })
        );
    });

    it('does not revalidate when the write failed', async () => {
        // Arrange
        promotions.create.mockResolvedValue({
            error: new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'nope')
        });

        // Act
        const result = await service.create({
            actor,
            experienceId: EXPERIENCE,
            request: createRequest
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(revalidate).not.toHaveBeenCalled();
    });

    it('listing works for the owner and reports the quota usage', async () => {
        // Arrange
        const listActor = createActor({
            id: OWNER,
            permissions: [PermissionEnum.OWNER_PROMOTION_VIEW_OWN]
        });

        // Act
        const result = await service.list({ actor: listActor, experienceId: EXPERIENCE });

        // Assert
        expect(result.data).toEqual({ items: [listed], activeCount: 3 });
        expect(model.findByExperience).toHaveBeenCalledWith({ experienceId: EXPERIENCE });
        expect(model.countActiveForExperienceOwner).toHaveBeenCalledWith({ ownerId: OWNER });
    });

    it('listing needs the own-view permission', async () => {
        // Act
        const result = await service.list({ actor, experienceId: EXPERIENCE });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });
});
