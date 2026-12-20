/**
 * POST /venues/:id/events/:eventId/suspend and /resume (HOS-2269, spec 6.2).
 *
 * The service is mocked: these tests pin what the ROUTE owns, the gate, the
 * order of the refusals in the error contract and the shape of the answer
 * (owner event, no internal notice columns).
 */
import {
    EntitlementKeyEnum,
    type PermissionEnum,
    PublicationStatusEnum,
    ServiceErrorCode,
    type VenueEventPublic
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const VENUE = '33333333-3333-4333-8333-333333333333';
const EVENT = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';

const mocks = vi.hoisted(() => ({
    suspend: vi.fn(),
    resume: vi.fn(),
    loadFacts: vi.fn(),
    effectiveSet: vi.fn()
}));

let actorId = OWNER;
let actorPermissions: PermissionEnum[] = [];
let entries: Array<{ key: string; value: number }> = [];

vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    VenueService: class {
        model = {};
    },
    suspendVenueEvent: mocks.suspend,
    resumeVenueEvent: mocks.resume
}));
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: mocks.effectiveSet
    })
}));

const { protectedSuspendVenueEventRoute } = await import(
    '../../../../src/routes/venue/protected/suspendEvent'
);
const { protectedResumeVenueEventRoute } = await import(
    '../../../../src/routes/venue/protected/resumeEvent'
);
const { createErrorHandler } = await import('../../../../src/middlewares/response');

function app() {
    const result = new Hono<AppBindings>();
    result.onError(createErrorHandler());
    result.use((c, next) => {
        c.set('actor', { id: actorId, roles: [], permissions: actorPermissions } as never);
        return next();
    });
    result.route('/', protectedSuspendVenueEventRoute);
    result.route('/', protectedResumeVenueEventRoute);
    return result;
}

const call = (action: 'suspend' | 'resume', eventId = EVENT) =>
    app().request(`/${VENUE}/events/${eventId}/${action}`, { method: 'POST' });

function storedEvent(over: Record<string, unknown> = {}): VenueEventPublic {
    return {
        id: EVENT,
        venueId: VENUE,
        title: 'Viernes de jazz',
        description: null,
        recurrence: 'weekly',
        date: null,
        weekday: 5,
        startTime: '21:00',
        endTime: null,
        ticketUrl: null,
        suspendedForDate: '2026-12-25',
        isActive: true,
        displayOrder: 0,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...over
    } as VenueEventPublic;
}

beforeEach(() => {
    vi.clearAllMocks();
    actorId = OWNER;
    actorPermissions = [];
    entries = [
        { key: EntitlementKeyEnum.EDIT_VENUE_INFO, value: 1 },
        { key: EntitlementKeyEnum.MANAGE_VENUE_EVENTS, value: 1 }
    ];
    mocks.loadFacts.mockImplementation(async () => ({
        facts: {
            ownerId: OWNER,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            businessLines: ['food']
        },
        ownerId: OWNER
    }));
    mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
        rehydrateEffectiveSet({
            version: 1,
            userId,
            vertical,
            hasLiveNonTrialTitle: false,
            inheritsTouristVip: false,
            entries: entries.map((entry) => ({ ...entry, strategy: 'MAX' as const }))
        })
    );
    mocks.suspend.mockResolvedValue({ data: { event: storedEvent() } });
    mocks.resume.mockResolvedValue({ data: { event: storedEvent({ suspendedForDate: null }) } });
});

describe('POST /venues/:id/events/:eventId/suspend and /resume', () => {
    it('answers 200 with the owner event and the suspended date', async () => {
        const suspended = await call('suspend');
        const resumed = await call('resume');

        expect(suspended.status).toBe(200);
        expect(resumed.status).toBe(200);
        const body = (await suspended.json()) as { data: { event: Record<string, unknown> } };
        expect(body.data.event).toMatchObject({
            id: EVENT,
            suspendedForDate: '2026-12-25',
            isPast: false
        });
        expect(mocks.suspend).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
            venueId: VENUE,
            eventId: EVENT
        });
        expect(mocks.resume).toHaveBeenCalledTimes(1);
    });

    it('never serialises the internal notice columns, even if the service leaked them', async () => {
        mocks.suspend.mockResolvedValue({
            data: {
                event: storedEvent({
                    notifiedSnapshot: { startTime: '21:00' },
                    changeTouchedAt: new Date(),
                    lastChangeNoticeAt: new Date(),
                    newNoticeAt: new Date(),
                    newNoticeRecipients: 4
                })
            }
        });

        const response = await call('suspend');

        const event = ((await response.json()) as { data: { event: Record<string, unknown> } }).data
            .event;
        for (const key of [
            'notifiedSnapshot',
            'changeTouchedAt',
            'lastChangeNoticeAt',
            'newNoticeAt',
            'newNoticeRecipients'
        ]) {
            expect(event).not.toHaveProperty(key);
        }
    });

    it.each([
        'suspend',
        'resume'
    ] as const)('%s: 403 ENTITLEMENT_REQUIRED without manage_venue_events, before touching the service', async (action) => {
        entries = [{ key: EntitlementKeyEnum.EDIT_VENUE_INFO, value: 1 }];

        const response = await call(action);

        expect(response.status).toBe(403);
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
            ServiceErrorCode.ENTITLEMENT_REQUIRED
        );
        expect(mocks.suspend).not.toHaveBeenCalled();
        expect(mocks.resume).not.toHaveBeenCalled();
    });

    it.each([
        'suspend',
        'resume'
    ] as const)('%s: an event of another venue answers 404, never 403', async (action) => {
        const refusal = {
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue event not found' }
        };
        mocks.suspend.mockResolvedValue(refusal);
        mocks.resume.mockResolvedValue(refusal);

        const response = await call(action);

        expect(response.status).toBe(404);
    });

    it('a stranger on someone else listing answers 404 from the listing gate', async () => {
        actorId = STRANGER;

        const response = await call('suspend');

        expect(response.status).toBe(404);
        expect(mocks.suspend).not.toHaveBeenCalled();
    });

    it('409 when that date is already suspended, with the machine reason', async () => {
        mocks.suspend.mockResolvedValue({
            error: {
                code: ServiceErrorCode.ALREADY_EXISTS,
                message: 'already suspended',
                details: { reason: 'ALREADY_SUSPENDED' },
                reason: 'ALREADY_SUSPENDED'
            }
        });

        const response = await call('suspend');

        expect(response.status).toBe(409);
        expect(
            ((await response.json()) as { error: { code: string; reason?: string } }).error
        ).toMatchObject({ code: ServiceErrorCode.ALREADY_EXISTS, reason: 'ALREADY_SUSPENDED' });
    });

    it('409 when there is nothing to resume', async () => {
        mocks.resume.mockResolvedValue({
            error: {
                code: ServiceErrorCode.ALREADY_EXISTS,
                message: 'not suspended',
                details: { reason: 'NOT_SUSPENDED' },
                reason: 'NOT_SUSPENDED'
            }
        });

        const response = await call('resume');

        expect(response.status).toBe(409);
    });

    it('422 for a one-off event with no upcoming date', async () => {
        mocks.suspend.mockResolvedValue({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'no upcoming date',
                details: { reason: 'NO_NEXT_OCCURRENCE' },
                reason: 'NO_NEXT_OCCURRENCE'
            }
        });

        const response = await call('suspend');

        expect(response.status).toBe(422);
    });

    it('400 for a malformed event id, before the service', async () => {
        const response = await call('suspend', 'not-a-uuid');

        expect(response.status).toBe(400);
        expect(mocks.suspend).not.toHaveBeenCalled();
    });
});
