import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { createPendingSources } from '../../../src/services/pending-items/sources';
import { createBenefitUsagesToConfirmSource } from '../../../src/services/pending-items/sources/benefit-usages-to-confirm.source';
import { createGuestUnreadMessagesSource } from '../../../src/services/pending-items/sources/guest-unread-messages.source';
import { createOwnerUnreadMessagesSource } from '../../../src/services/pending-items/sources/owner-unread-messages.source';
import { createReferralUpdatesSource } from '../../../src/services/pending-items/sources/referral-updates.source';
import { createReviewsToAnswerSource } from '../../../src/services/pending-items/sources/reviews-to-answer.source';
import type { ServiceOutput } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';

const ok = (count: number) => async () => ({ data: { count } });
it('registers the manual agreement installment warning', () => {
    const review = { countUnansweredReceived: vi.fn() };
    const sources = createPendingSources({
        conversations: { getUnreadCount: vi.fn() },
        benefitUsages: { countPendingForHost: vi.fn() },
        reviews: { accommodation: review, venue: review, experience: review },
        canRespondToReviews: vi.fn(),
        countOverduePlans: vi.fn(),
        findIncompleteDrafts: vi.fn(),
        countReferralUpdates: vi.fn()
    });
    expect(sources.filter((source) => source.kind === 'agreement_installment_due')).toMatchObject([
        { severity: 'warning', href: '/mi-cuenta/suscripcion' }
    ]);
});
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
            conversations: { getUnreadCount: vi.fn() }
        });

        expect(
            source.appliesTo({
                actor: createActor({ permissions: [PermissionEnum.CONVERSATION_VIEW_OWN] })
            })
        ).toBe(true);
        expect(source.appliesTo({ actor: createActor({ permissions: [] }) })).toBe(false);
    });

    it('counts the OWNER side across every vertical the actor owns (HOS-2186)', async () => {
        const getUnreadCount = vi.fn(ok(2));
        const source = createOwnerUnreadMessagesSource({ conversations: { getUnreadCount } });
        const actor = createActor();

        await expect(source.count({ actor })).resolves.toEqual({ count: 2 });
        expect(getUnreadCount).toHaveBeenCalledWith({
            actorId: actor.id,
            actorSide: 'OWNER',
            allVerticals: true
        });
    });

    it('throws when the service answers an error, so the response turns partial', async () => {
        const source = createOwnerUnreadMessagesSource({
            conversations: { getUnreadCount: vi.fn(fail) }
        });

        await expect(source.count({ actor: createActor() })).rejects.toThrow('boom');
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

describe('reviews_to_answer source (three verticals, HOS-3117)', () => {
    type Vertical = 'accommodation' | 'venue' | 'experience';
    const HREF = {
        accommodation: '/mi-cuenta/resenas-recibidas?filtro=sin-responder',
        venue: '/mi-cuenta/comercio/venue/resenas?filtro=sin-responder',
        experience: '/mi-cuenta/comercio/experience/resenas?filtro=sin-responder'
    } as const;

    /** `unanswered` is what each vertical owes; `canRespond` is the plan gate per vertical. */
    const build = (input: {
        unanswered?: Partial<Record<Vertical, number>>;
        canRespond?: Partial<Record<Vertical, boolean>>;
    }) => {
        const count = (vertical: Vertical) => vi.fn(ok(input.unanswered?.[vertical] ?? 0));
        const ports = {
            accommodation: { countUnansweredReceived: count('accommodation') },
            venue: { countUnansweredReceived: count('venue') },
            experience: { countUnansweredReceived: count('experience') }
        };
        const canRespondToReviews = vi.fn(
            async ({ vertical }: { userId: string; vertical: Vertical }) =>
                input.canRespond?.[vertical] ?? true
        );
        const source = createReviewsToAnswerSource({ reviews: ports, canRespondToReviews });
        return { source, ports, canRespondToReviews };
    };

    it('applies to a signed-in actor and not to one without an id', () => {
        const { source } = build({});

        expect(source.appliesTo({ actor: createActor() })).toBe(true);
        expect(source.appliesTo({ actor: createActor({ id: '' }) })).toBe(false);
    });

    it.each([
        'accommodation',
        'venue',
        'experience'
    ] as const)('counts the %s reviews to answer and links to its panel', async (vertical) => {
        const { source, canRespondToReviews } = build({ unanswered: { [vertical]: 3 } });
        const actor = createActor();

        await expect(source.count({ actor })).resolves.toEqual({ count: 3, href: HREF[vertical] });
        expect(canRespondToReviews).toHaveBeenCalledTimes(1);
        expect(canRespondToReviews).toHaveBeenCalledWith({ userId: actor.id, vertical });
    });

    it.each([
        'accommodation',
        'venue',
        'experience'
    ] as const)('reports nothing for %s when respond_reviews is NOT granted there', async (vertical) => {
        const { source } = build({
            unanswered: { [vertical]: 3 },
            canRespond: { [vertical]: false }
        });

        await expect(source.count({ actor: createActor() })).resolves.toEqual({ count: 0 });
    });

    it('sums the verticals and links to the one owing the most answers', async () => {
        const { source } = build({ unanswered: { accommodation: 1, venue: 4, experience: 2 } });

        await expect(source.count({ actor: createActor() })).resolves.toEqual({
            count: 7,
            href: HREF.venue
        });
    });

    it('leaves out a vertical whose plan cannot answer, and links to one that can', async () => {
        const { source } = build({
            unanswered: { accommodation: 1, venue: 4, experience: 2 },
            canRespond: { venue: false }
        });

        await expect(source.count({ actor: createActor() })).resolves.toEqual({
            count: 3,
            href: HREF.experience
        });
    });

    it('breaks a tie in favour of accommodation, then venue', async () => {
        const { source } = build({ unanswered: { accommodation: 2, venue: 2, experience: 2 } });

        await expect(source.count({ actor: createActor() })).resolves.toEqual({
            count: 6,
            href: HREF.accommodation
        });
    });

    it('does not read any effective set when there is nothing to answer', async () => {
        const { source, canRespondToReviews } = build({});

        await expect(source.count({ actor: createActor() })).resolves.toEqual({ count: 0 });
        expect(canRespondToReviews).not.toHaveBeenCalled();
    });

    it('throws when a vertical count fails, so the response turns partial', async () => {
        const { source, ports } = build({});
        ports.venue.countUnansweredReceived = vi.fn(
            fail
        ) as unknown as typeof ports.venue.countUnansweredReceived;

        await expect(source.count({ actor: createActor() })).rejects.toThrow('boom');
    });
});

describe('referral_updates source (HOS-3144)', () => {
    it('is an informational item linking to the referrals page, for every signed-in actor', () => {
        // Arrange
        const source = createReferralUpdatesSource({ countReferralUpdates: vi.fn() });

        // Act / Assert
        expect(source.kind).toBe('referral_updates');
        expect(source.severity).toBe('info');
        expect(source.href).toBe('/mi-cuenta/referidos');
        expect(source.appliesTo({ actor: createActor() })).toBe(true);
    });

    it('counts the actor own referral updates', async () => {
        // Arrange
        const countReferralUpdates = vi.fn(async () => ({ count: 2 }));
        const source = createReferralUpdatesSource({ countReferralUpdates });
        const actor = createActor();

        // Act
        const result = await source.count({ actor });

        // Assert
        expect(result).toEqual({ count: 2 });
        expect(countReferralUpdates).toHaveBeenCalledWith({ userId: actor.id });
    });

    it('throws when the count fails, so the response turns partial', async () => {
        const source = createReferralUpdatesSource({
            countReferralUpdates: vi.fn(async () => {
                throw new Error('boom');
            })
        });

        await expect(source.count({ actor: createActor() })).rejects.toThrow('boom');
    });
});
