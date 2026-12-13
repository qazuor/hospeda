import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { createBenefitUsagesToConfirmSource } from '../../../src/services/pending-items/sources/benefit-usages-to-confirm.source';
import { createGuestUnreadMessagesSource } from '../../../src/services/pending-items/sources/guest-unread-messages.source';
import { createOwnerUnreadMessagesSource } from '../../../src/services/pending-items/sources/owner-unread-messages.source';
import { createReviewsToAnswerSource } from '../../../src/services/pending-items/sources/reviews-to-answer.source';
import type { ServiceOutput } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';

const ok = (count: number) => async () => ({ data: { count } });
const fail = async (): Promise<ServiceOutput<{ count: number }>> => ({
    error: { code: ServiceErrorCode.INTERNAL_ERROR, message: 'boom' }
});

describe('guest_unread_messages source', () => {
    it('applies to a signed-in actor and not to an actor without an id', () => {
        const source = createGuestUnreadMessagesSource({
            conversations: { getUnreadCount: vi.fn() }
        });

        expect(source.appliesTo({ actor: createActor() })).toBe(true);
        expect(source.appliesTo({ actor: createActor({ id: '' }) })).toBe(false);
    });

    it('delegates to the conversation count as the GUEST side', async () => {
        const getUnreadCount = vi.fn(ok(3));
        const source = createGuestUnreadMessagesSource({ conversations: { getUnreadCount } });
        const actor = createActor();

        const result = await source.count({ actor });

        expect(result).toEqual({ count: 3 });
        expect(getUnreadCount).toHaveBeenCalledWith({ actorId: actor.id, actorSide: 'GUEST' });
    });

    it('throws when the service answers an error, so the response turns partial', async () => {
        const source = createGuestUnreadMessagesSource({
            conversations: { getUnreadCount: vi.fn(fail) }
        });

        await expect(source.count({ actor: createActor() })).rejects.toThrow('boom');
    });
});

describe('owner_unread_messages source', () => {
    it('applies only with the CONVERSATION_VIEW_OWN permission', () => {
        const source = createOwnerUnreadMessagesSource({
            conversations: { getUnreadCount: vi.fn() },
            accommodations: { findInboxAccommodationIds: vi.fn() }
        });

        expect(
            source.appliesTo({
                actor: createActor({ permissions: [PermissionEnum.CONVERSATION_VIEW_OWN] })
            })
        ).toBe(true);
        expect(source.appliesTo({ actor: createActor({ permissions: [] }) })).toBe(false);
    });

    it('answers 0 without querying conversations when the actor owns no accommodation', async () => {
        const getUnreadCount = vi.fn(ok(9));
        const source = createOwnerUnreadMessagesSource({
            conversations: { getUnreadCount },
            accommodations: { findInboxAccommodationIds: vi.fn(async () => []) }
        });

        await expect(source.count({ actor: createActor() })).resolves.toEqual({ count: 0 });
        expect(getUnreadCount).not.toHaveBeenCalled();
    });

    it('counts the OWNER side scoped to the owned accommodations', async () => {
        const getUnreadCount = vi.fn(ok(2));
        const source = createOwnerUnreadMessagesSource({
            conversations: { getUnreadCount },
            accommodations: { findInboxAccommodationIds: vi.fn(async () => ['a-1', 'a-2']) }
        });
        const actor = createActor();

        await expect(source.count({ actor })).resolves.toEqual({ count: 2 });
        expect(getUnreadCount).toHaveBeenCalledWith({
            actorId: actor.id,
            actorSide: 'OWNER',
            accommodationIds: ['a-1', 'a-2']
        });
    });
});

describe('benefit_usages_to_confirm source', () => {
    it('applies to a signed-in actor and not to one without an id', () => {
        const source = createBenefitUsagesToConfirmSource({
            usages: { countPendingForHost: vi.fn() }
        });

        expect(source.appliesTo({ actor: createActor() })).toBe(true);
        expect(source.appliesTo({ actor: createActor({ id: '' }) })).toBe(false);
    });

    it('delegates to countPendingForHost with the actor', async () => {
        const countPendingForHost = vi.fn(ok(4));
        const source = createBenefitUsagesToConfirmSource({ usages: { countPendingForHost } });
        const actor = createActor();

        await expect(source.count({ actor })).resolves.toEqual({ count: 4 });
        expect(countPendingForHost).toHaveBeenCalledWith(actor);
    });
});

describe('reviews_to_answer source', () => {
    const build = (input: { unanswered: number; canRespond: boolean }) => {
        const countUnansweredReceived = vi.fn(ok(input.unanswered));
        const canRespondToReviews = vi.fn(async () => input.canRespond);
        const source = createReviewsToAnswerSource({
            reviews: { countUnansweredReceived },
            canRespondToReviews
        });
        return { source, countUnansweredReceived, canRespondToReviews };
    };

    it('applies to a signed-in actor and not to one without an id', () => {
        const { source } = build({ unanswered: 0, canRespond: true });

        expect(source.appliesTo({ actor: createActor() })).toBe(true);
        expect(source.appliesTo({ actor: createActor({ id: '' }) })).toBe(false);
    });

    it('reports the unanswered count when respond_reviews is granted', async () => {
        const { source, canRespondToReviews } = build({ unanswered: 3, canRespond: true });
        const actor = createActor();

        await expect(source.count({ actor })).resolves.toEqual({ count: 3 });
        expect(canRespondToReviews).toHaveBeenCalledWith({ userId: actor.id });
    });

    it('reports nothing when respond_reviews is NOT granted, even with unanswered reviews', async () => {
        const { source } = build({ unanswered: 3, canRespond: false });

        await expect(source.count({ actor: createActor() })).resolves.toEqual({ count: 0 });
    });

    it('does not read the effective set when there is nothing to answer', async () => {
        const { source, canRespondToReviews } = build({ unanswered: 0, canRespond: true });

        await expect(source.count({ actor: createActor() })).resolves.toEqual({ count: 0 });
        expect(canRespondToReviews).not.toHaveBeenCalled();
    });
});
