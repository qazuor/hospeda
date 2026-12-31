// @vitest-environment jsdom
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { UserMenuQuickLinks } from '@/components/shared/navigation/UserMenuQuickLinks';
import { useTouristMenuPlan } from '@/components/shared/navigation/use-tourist-menu-plan';
import { createT } from '@/lib/i18n';
import { getCuratedAccountNav } from '@/lib/nav-avatar';

const { catalog, pricingSituation, listMine, agreementsMine } = vi.hoisted(() => ({
    catalog: vi.fn(),
    pricingSituation: vi.fn(),
    listMine: vi.fn(),
    agreementsMine: vi.fn(async (): Promise<unknown> => ({ ok: true, data: { agreements: [] } }))
}));
vi.mock('@/lib/billing/gate-plan-names', () => ({ readTouristCatalog: catalog }));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({
    agreementsApi: { mine: agreementsMine }
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { pricingSituation, listMine }
}));

const floor = { name: 'Free floor', vertical: 'tourist', entitlements: [], limits: {} };
const paid = {
    id: 'plan-traveler-paid',
    name: 'Renamed traveler tier',
    slug: 'traveler-paid',
    vertical: 'tourist',
    isActive: true,
    entitlements: ['price_alerts'],
    limits: {},
    billingOptions: {},
    sortOrder: 1
};

it.each([
    ['es', 'hasta 15/12'],
    ['en', 'until 12/15'],
    ['pt', 'até 15/12']
] as const)('uses the %s locale and the Argentina calendar day for renewal', (locale, renewal) => {
    const { quickItems } = getCuratedAccountNav({ permissions: [] });

    render(
        <UserMenuQuickLinks
            items={quickItems}
            locale={locale}
            plan={{ name: paid.name, paid: true, until: '2026-12-16T01:30:00Z', upgrade: null }}
            t={createT(locale)}
            onNavigate={vi.fn()}
        />
    );

    expect(screen.getByText(`${paid.name} ${renewal}`)).toBeVisible();
});

it.each([
    [
        'free',
        { situation: 'CHECKOUT' },
        true,
        { name: floor.name, paid: false, upgrade: paid.name }
    ],
    [
        'direct',
        { situation: 'SUBSCRIBED', status: 'ACTIVE', currentPlanSlug: paid.slug },
        true,
        { name: paid.name, paid: true, until: '2026-12-05T12:00:00Z', upgrade: null }
    ],
    [
        'inherited',
        { situation: 'TOURIST_VIP_INHERITED' },
        true,
        { name: paid.name, paid: true, until: null, upgrade: null }
    ],
    [
        'HOS-2665 granted',
        {
            situation: 'GRANTED',
            planId: 'plan-traveler-paid',
            planVersionId: 'floor-version',
            planName: 'Stored plan name',
            since: '2026-11-01T10:00:00.000Z'
        },
        true,
        { name: paid.name, paid: true, until: null, upgrade: null }
    ],
    [
        'HOS-2665 granted plan outside the sellable catalog',
        {
            situation: 'GRANTED',
            planId: 'plan-retired',
            planVersionId: 'floor-version',
            planName: 'Stored plan name',
            since: '2026-11-01T10:00:00.000Z'
        },
        true,
        { name: 'Stored plan name', paid: true, until: null, upgrade: null }
    ],
    ['missing catalog', { situation: 'CHECKOUT' }, false, null],
    ['failed situation read', null, true, null]
])('resolves the %s menu state', async (_label, situation, catalogOk, expected) => {
    vi.clearAllMocks();
    catalog.mockResolvedValue(catalogOk ? { ok: true, plans: [floor, paid] } : { ok: false });
    pricingSituation.mockResolvedValue(situation ? { ok: true, data: situation } : { ok: false });
    listMine.mockResolvedValue({
        ok: true,
        data: {
            subscriptions: [
                {
                    vertical: 'tourist',
                    status: 'ACTIVE',
                    plan: { slug: paid.slug },
                    nextCharge: { at: '2026-12-05T12:00:00Z' }
                }
            ]
        }
    });

    const { result } = renderHook(() => useTouristMenuPlan({ account: 'account', open: true }));

    await waitFor(() => {
        expect(pricingSituation).toHaveBeenCalledWith({
            vertical: 'tourist',
            cookieHeader: undefined
        });
        if (expected) expect(result.current).toMatchObject(expected);
        else expect(result.current).toBeNull();
    });
});

it('P-106 reads the business plans in force and marks the inherited Turista VIP as included', async () => {
    vi.clearAllMocks();
    catalog.mockResolvedValue({ ok: true, plans: [floor, paid] });
    pricingSituation.mockResolvedValue({ ok: true, data: { situation: 'TOURIST_VIP_INHERITED' } });
    const row = (vertical: string, status: string, name = 'Premium') => ({
        vertical,
        status,
        pause: null,
        plan: { slug: `${vertical}-premium`, name }
    });
    listMine.mockResolvedValue({
        ok: true,
        data: {
            subscriptions: [
                row('accommodation', 'ACTIVE'),
                row('venue', 'GRACE_PERIOD'),
                row('experience', 'SUSPENDED')
            ],
            permanentGrants: [{ vertical: 'partner', plan: { slug: 'gold', name: 'Gold' } }]
        }
    });

    const { result } = renderHook(() => useTouristMenuPlan({ account: 'account', open: true }));

    await waitFor(() =>
        expect(result.current).toMatchObject({
            name: paid.name,
            included: true,
            businessPlans: [
                { vertical: 'accommodation', name: 'Premium' },
                { vertical: 'venue', name: 'Premium' },
                { vertical: 'partner', name: 'Gold' }
            ]
        })
    );
});

it('P-106 shows a paid business plan instead of the free tourist floor', () => {
    render(
        <UserMenuQuickLinks
            items={getCuratedAccountNav({ permissions: [] }).quickItems}
            locale="es"
            plan={{
                name: floor.name,
                paid: false,
                until: null,
                upgrade: null,
                businessPlans: [{ vertical: 'accommodation', name: 'Básico' }]
            }}
            t={createT('es')}
            onNavigate={vi.fn()}
        />
    );

    expect(screen.getByText('Alojamiento Básico')).toBeVisible();
});

const agreement = (
    status: string,
    lines: readonly (readonly [string, string])[],
    paymentMethod = 'CARD'
) => ({
    ok: true,
    data: {
        agreements: [
            {
                status: 'ACTIVE',
                payer: {
                    status,
                    nextChargeAt: '2026-12-20T12:00:00Z',
                    graceEndsAt: null,
                    serviceEndsAt: '2026-12-25T12:00:00Z'
                },
                version: {
                    paymentMethod,
                    lines: lines.map(([vertical, planName]) => ({ vertical, planName }))
                }
            }
        ]
    }
});

it.each([
    ['ACTIVE', '2026-12-20T12:00:00Z'],
    ['GRACE_PERIOD', null],
    ['CANCEL_SCHEDULED', '2026-12-25T12:00:00Z']
])('HOS-3460 names the agreed plan of a %s agreement', async (status, until) => {
    vi.clearAllMocks();
    catalog.mockResolvedValue({ ok: true, plans: [floor, paid] });
    pricingSituation.mockResolvedValue({
        ok: true,
        data: { situation: 'AGREEMENT', agreementState: 'INCLUDED' }
    });
    listMine.mockResolvedValue({ ok: true, data: { subscriptions: [] } });
    agreementsMine.mockResolvedValueOnce(
        agreement(status, [
            ['tourist', 'Viajero acordado'],
            ['venue', 'Local acordado']
        ])
    );

    const { result } = renderHook(() => useTouristMenuPlan({ account: 'account', open: true }));

    await waitFor(() =>
        expect(result.current).toEqual({
            name: 'Viajero acordado',
            paid: true,
            until,
            upgrade: null,
            businessPlans: [{ vertical: 'venue', name: 'Local acordado' }]
        })
    );
});

it('HOS-3460 claims no tourist plan for a suspended agreement, and no business line', async () => {
    vi.clearAllMocks();
    catalog.mockResolvedValue({ ok: true, plans: [floor, paid] });
    pricingSituation.mockResolvedValue({
        ok: true,
        data: { situation: 'AGREEMENT', agreementState: 'INCLUDED' }
    });
    listMine.mockResolvedValue({ ok: true, data: { subscriptions: [] } });
    agreementsMine.mockResolvedValueOnce(agreement('SUSPENDED', [['tourist', 'Viajero acordado']]));

    const { result } = renderHook(() => useTouristMenuPlan({ account: 'account', open: true }));

    await waitFor(() => expect(agreementsMine).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBeNull();
});

it.each([
    ['AGREEMENT', { situation: 'AGREEMENT', agreementState: 'INCLUDED' }],
    ['CHECKOUT', { situation: 'CHECKOUT' }]
])('claims no free plan nor offers one when the agreements are unread (%s)', async (_l, state) => {
    vi.clearAllMocks();
    catalog.mockResolvedValue({ ok: true, plans: [floor, paid] });
    pricingSituation.mockResolvedValue({ ok: true, data: state });
    listMine.mockResolvedValue({ ok: true, data: { subscriptions: [] } });
    agreementsMine.mockResolvedValueOnce({ ok: false });

    const { result } = renderHook(() => useTouristMenuPlan({ account: 'account', open: true }));

    await waitFor(() => expect(agreementsMine).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBeNull();
});

it('still names the business subscriptions when the agreements are unread', async () => {
    vi.clearAllMocks();
    catalog.mockResolvedValue({ ok: true, plans: [floor, paid] });
    pricingSituation.mockResolvedValue({ ok: true, data: { situation: 'CHECKOUT' } });
    listMine.mockResolvedValue({
        ok: true,
        data: {
            subscriptions: [
                { vertical: 'venue', status: 'ACTIVE', plan: { slug: 'v', name: 'Pro' } }
            ]
        }
    });
    agreementsMine.mockRejectedValueOnce(new Error('down'));

    const { result } = renderHook(() => useTouristMenuPlan({ account: 'account', open: true }));

    await waitFor(() =>
        expect(result.current).toEqual({
            name: '',
            paid: false,
            until: null,
            upgrade: null,
            businessPlans: [{ vertical: 'venue', name: 'Pro' }]
        })
    );
});

it('keeps a paid tourist plan when the agreements are unread', async () => {
    vi.clearAllMocks();
    catalog.mockResolvedValue({ ok: true, plans: [floor, paid] });
    pricingSituation.mockResolvedValue({
        ok: true,
        data: { situation: 'SUBSCRIBED', status: 'ACTIVE', currentPlanSlug: paid.slug }
    });
    listMine.mockResolvedValue({
        ok: true,
        data: {
            subscriptions: [{ vertical: 'tourist', status: 'ACTIVE', plan: { slug: paid.slug } }]
        }
    });
    agreementsMine.mockResolvedValueOnce({ ok: false });

    const { result } = renderHook(() => useTouristMenuPlan({ account: 'account', open: true }));

    await waitFor(() => expect(result.current).toMatchObject({ name: paid.name, paid: true }));
});
