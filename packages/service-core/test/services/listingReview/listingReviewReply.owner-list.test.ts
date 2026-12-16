/**
 * @fileoverview `listReceivedByOwner` of the venue and experience reply services
 * (HOS-3050): the owner-wide list across all of an owner's listings of a vertical.
 *
 * The owner is the ACTOR, never an id the caller supplies, so a foreign review cannot
 * be requested and an owner with no listing simply gets an empty page.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ExperienceReviewReplyService,
    VenueReviewReplyService
} from '../../../src/services/listingReview/listingReviewReply.verticals';
import { ActorFactoryBuilder } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

const OWNER_ID = getMockId('user', 'owner-list-owner');
const STRANGER_ID = getMockId('user', 'owner-list-stranger');
const CASES = [
    { name: 'venue', Service: VenueReviewReplyService },
    { name: 'experience', Service: ExperienceReviewReplyService }
] as const;

describe.each(CASES)('$name reply service listReceivedByOwner', ({ Service }) => {
    function build(result = { items: [] as unknown[], total: 0 }) {
        const model = createModelMock();
        const finder = vi.fn(async () => result);
        (model as unknown as Record<string, unknown>).findReceivedByOwner = finder;
        const service = new (
            Service as new (
                c: unknown,
                m: unknown
            ) => InstanceType<typeof Service>
        )({ logger: createLoggerMock() }, { model });
        return { service, finder };
    }
    const actorOf = (id: string) =>
        new ActorFactoryBuilder().withId(id).withPermissions([]).build();
    const firstArg = (finder: ReturnType<typeof vi.fn>) =>
        (finder.mock.calls as unknown[][])[0]?.[0];

    beforeEach(() => vi.clearAllMocks());

    it('scopes the query to the ACTOR as owner, never to a caller-supplied id', async () => {
        const { service, finder } = build();

        const result = await service.listReceivedByOwner({
            actor: actorOf(STRANGER_ID),
            page: 2,
            pageSize: 5,
            unanswered: true
        });

        expect(result.error).toBeUndefined();
        expect(firstArg(finder)).toEqual({
            ownerId: STRANGER_ID,
            unanswered: true,
            page: 2,
            pageSize: 5
        });
    });

    it('defaults to page 1 of 10, all reviews', async () => {
        const { service, finder } = build();

        await service.listReceivedByOwner({ actor: actorOf(OWNER_ID) });

        expect(firstArg(finder)).toEqual({
            ownerId: OWNER_ID,
            unanswered: false,
            page: 1,
            pageSize: 10
        });
    });

    it('returns what the model found', async () => {
        const row = { id: 'r1', listingId: 'l1', listingName: 'Lugar' };
        const { service } = build({ items: [row], total: 1 });

        const result = await service.listReceivedByOwner({ actor: actorOf(OWNER_ID) });

        expect(result.data).toEqual({ items: [row], total: 1 });
    });
});

describe.each(CASES)('$name reply service countUnansweredReceived (HOS-3117)', ({ Service }) => {
    function build(total: number) {
        const model = createModelMock();
        const finder = vi.fn(async () => ({ items: [], total }));
        (model as unknown as Record<string, unknown>).findReceivedByOwner = finder;
        const service = new (
            Service as new (
                c: unknown,
                m: unknown
            ) => InstanceType<typeof Service>
        )({ logger: createLoggerMock() }, { model });
        return { service, finder };
    }
    const actor = new ActorFactoryBuilder().withId(OWNER_ID).withPermissions([]).build();

    it("reads the panel's own «Sin responder» query for the actor and returns its total", async () => {
        const { service, finder } = build(7);

        const result = await service.countUnansweredReceived({ actor });

        expect(result.data).toEqual({ count: 7 });
        expect((finder.mock.calls as unknown[][])[0]?.[0]).toEqual({
            ownerId: OWNER_ID,
            unanswered: true,
            page: 1,
            pageSize: 1
        });
    });

    it('answers 0 for an owner with nothing to answer', async () => {
        const { service } = build(0);

        const result = await service.countUnansweredReceived({ actor });

        expect(result.data).toEqual({ count: 0 });
    });
});
