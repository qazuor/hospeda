/**
 * HOS-3460 (AC-3.20): the host dashboard names an agreed plan as its own thing, never as "no
 * subscription" and never with an invented `subscriptionStatus`.
 */
import { RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../src/types';

const { planState, titles } = vi.hoisted(() => ({ planState: vi.fn(), titles: vi.fn() }));

vi.mock('@repo/service-core', async (importActual) => ({
    ...(await importActual<typeof import('@repo/service-core')>()),
    readOwnPlanState: planState,
    readOwnAgreementTitles: titles,
    AccommodationService: class {
        getByOwner = async () => ({ data: { accommodations: [] } });
    },
    ConversationService: class {}
}));
vi.mock('../../src/utils/clock', () => ({
    getClock: () => ({ clock: { now: () => new Date('2026-11-22T12:00:00Z') } })
}));

const { hostDashboardRoute } = await import('../../src/routes/host/protected/dashboard');

const agreed = (vertical: string, status = 'ACTIVE', planName = `Private ${vertical}`) => ({
    agreementId: '00000000-0000-4000-8000-0000000000a1',
    vertical,
    planSlug: `private-${vertical}`,
    planName,
    planVersionId: '00000000-0000-4000-8000-0000000000b1',
    status,
    nextChargeAt: null,
    graceEndsAt: null,
    serviceEndsAt: status === 'CANCEL_SCHEDULED' ? new Date('2026-12-01T00:00:00Z') : null
});

const common = (vertical: string, status = 'ACTIVE') => ({
    vertical,
    status,
    plan: { slug: `common-${vertical}`, name: `Common ${vertical}` },
    serviceEndsAt: null
});

async function read() {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', {
            id: '00000000-0000-0000-0000-000000000010',
            roles: [RoleEnum.HOST],
            permissions: []
        });
        return next();
    });
    app.route('/', hostDashboardRoute);
    const response = await app.request('/dashboard');
    return (await response.json()).data;
}

beforeEach(() => {
    vi.clearAllMocks();
    planState.mockResolvedValue({ subscriptions: [] });
    titles.mockResolvedValue({ titles: [] });
});

describe('HOS-3460 host dashboard with an agreed plan', () => {
    it.each([
        ['ACTIVE', 'active', null],
        ['GRACE_PERIOD', 'past_due', null],
        ['SUSPENDED', 'past_due', null],
        ['CANCEL_SCHEDULED', 'cancelled', '2026-12-01T00:00:00.000Z']
    ])('answers a %s agreement with the private plan', async (status, coarse, serviceEndsAt) => {
        titles.mockResolvedValue({ titles: [agreed('accommodation', status)] });

        const data = await read();

        expect(data.plan).toEqual({
            slug: 'private-accommodation',
            name: 'Private accommodation',
            status: coarse,
            subscriptionStatus: null,
            agreement: { agreementId: '00000000-0000-4000-8000-0000000000a1', status },
            serviceEndsAt,
            isTrial: false
        });
        expect(data.planUnavailable).toBe(false);
    });

    it('prefers the accommodation subscription, and never reads the agreement then', async () => {
        planState.mockResolvedValue({ subscriptions: [common('accommodation')] });

        const data = await read();

        expect(data.plan).toMatchObject({ name: 'Common accommodation', agreement: null });
        expect(data.plan.subscriptionStatus).toBe('ACTIVE');
        expect(titles).not.toHaveBeenCalled();
    });

    it('prefers the agreed accommodation over another vertical or a declined signup', async () => {
        planState.mockResolvedValue({
            subscriptions: [common('venue'), common('accommodation', 'CHARGE_DECLINED')]
        });
        titles.mockResolvedValue({ titles: [agreed('experience'), agreed('accommodation')] });

        expect((await read()).plan.name).toBe('Private accommodation');
    });

    it('keeps a live subscription of another vertical over an agreement of another', async () => {
        planState.mockResolvedValue({ subscriptions: [common('venue')] });
        titles.mockResolvedValue({ titles: [agreed('experience')] });

        expect((await read()).plan.name).toBe('Common venue');
    });

    it('keeps a live subscription of another vertical next to a declined accommodation', async () => {
        planState.mockResolvedValue({
            subscriptions: [common('accommodation', 'CHARGE_DECLINED'), common('venue')]
        });
        titles.mockResolvedValue({ titles: [agreed('experience')] });

        expect((await read()).plan.name).toBe('Common venue');
    });

    it('falls back to another agreed vertical, also over a declined signup', async () => {
        planState.mockResolvedValue({ subscriptions: [common('venue', 'CHARGE_DECLINED')] });
        titles.mockResolvedValue({ titles: [agreed('experience')] });

        expect((await read()).plan.name).toBe('Private experience');
    });

    it('says the plan is unknown, never absent, when the agreement cannot be read', async () => {
        titles.mockRejectedValue(new Error('down'));

        const data = await read();

        expect(data.plan).toBeNull();
        expect(data.planUnavailable).toBe(true);
    });
});
