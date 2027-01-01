import fs from 'node:fs';
import path from 'node:path';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { resolvePlanStat } from '../../../src/components/account/dashboard/plan-stat';
import {
    getActionStatusKey,
    parsePlanNames,
    resolveDashboardFreeCard,
    resolveDashboardPlanStat,
    resolveDashboardTrialStat,
    statusNeedsAction
} from '../../../src/lib/billing/dashboard-plan-stat';
import { createT } from '../../../src/lib/i18n';

const { listMine, agreementsMine } = vi.hoisted(() => ({
    listMine: vi.fn(),
    agreementsMine: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { listMine },
    publishApi: { trialSummary: vi.fn(async () => ({ ok: false })) }
}));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({
    agreementsApi: { mine: agreementsMine }
}));

const plan = {
    slug: 'owner-basico',
    name: 'Basic',
    status: 'ACTIVE',
    vertical: 'accommodation'
} as const;

describe('TEST:1756:9-11 dashboard plan stat resolver', () => {
    it('TEST:1756:9 prefers a translation and falls back to the API name', () => {
        expect(
            resolveDashboardPlanStat({
                plan,
                activeSubscriptionsCount: 1,
                planNames: { 'owner-basico': 'Básico' }
            })
        ).toEqual({ kind: 'single', label: 'Básico', statusKey: 'active' });
        expect(
            resolveDashboardPlanStat({ plan, activeSubscriptionsCount: 1, planNames: {} }).label
        ).toBe('Basic');
        expect(
            resolveDashboardPlanStat({
                plan,
                activeSubscriptionsCount: 1,
                planNames: { 'owner-basico': 'owner-basico' }
            }).label
        ).toBe('Basic');
    });

    it.each([
        ['ACTIVE', 'active'],
        ['GRACE_PERIOD', 'grace-period'],
        ['SUSPENDED', 'suspended'],
        ['CANCEL_SCHEDULED', 'cancel-scheduled'],
        ['PAUSED', 'paused']
    ] as const)('TEST:1756:9 maps %s to %s', (status, statusKey) => {
        expect(
            resolveDashboardPlanStat({
                plan: { ...plan, status },
                activeSubscriptionsCount: 1,
                planNames: {}
            })
        ).toMatchObject({ kind: 'single', statusKey });
    });

    it('TEST:1756:10 handles free, multiple and safely parsed plan maps', () => {
        expect(
            resolveDashboardPlanStat({ plan: null, activeSubscriptionsCount: 0, planNames: {} })
        ).toEqual({ kind: 'free' });
        expect(
            resolveDashboardPlanStat({ plan: null, activeSubscriptionsCount: 2, planNames: {} })
        ).toEqual({ kind: 'multiple', count: 2 });
        expect(
            resolveDashboardPlanStat({ plan: null, activeSubscriptionsCount: 4, planNames: {} })
        ).toEqual({ kind: 'multiple', count: 4 });
        expect(parsePlanNames(null)).toEqual({});
        expect(parsePlanNames('{bad')).toEqual({});
        expect(parsePlanNames('{"owner-basico":"Básico","bad":1}')).toEqual({
            'owner-basico': 'Básico'
        });
    });
});

describe('HOS-1996 dashboard trial stat resolver', () => {
    const running = (endsAt: string | null) => ({
        status: 'TRIAL_ACTIVE' as const,
        startedAt: '2026-11-02T17:48:40.000Z',
        endsAt,
        totalDays: 30,
        origins: { base: 30, promo: 0, support: 0, reopen: 0, uncovered: 0 }
    });

    it('reads an active trial with no paid subscription as a trial, not as free', () => {
        // Arrange: /users/me/stats reports no plan while the Hospeda-owned trial runs.
        expect(
            resolveDashboardPlanStat({ plan: null, activeSubscriptionsCount: 0, planNames: {} })
        ).toEqual({ kind: 'free' });

        // Act
        const stat = resolveDashboardTrialStat({
            summaries: [{ status: 'NONE' }, running('2026-12-02T17:48:40.000Z')]
        });

        // Assert
        expect(stat).toEqual({ kind: 'trial', endsAt: '2026-12-02T17:48:40.000Z' });
    });

    it('stays none without any active trial', () => {
        const ended = { ...running('2026-10-01T00:00:00.000Z'), status: 'TRIAL_EXPIRED' as const };
        expect(resolveDashboardTrialStat({ summaries: [] })).toEqual({ kind: 'none' });
        expect(resolveDashboardTrialStat({ summaries: [{ status: 'NONE' }, ended] })).toEqual({
            kind: 'none'
        });
    });

    it('picks the earliest end date and sorts an undated trial last', () => {
        const stat = resolveDashboardTrialStat({
            summaries: [
                running(null),
                running('2026-12-20T00:00:00.000Z'),
                running('2026-12-02T00:00:00.000Z')
            ]
        });
        expect(stat).toEqual({ kind: 'trial', endsAt: '2026-12-02T00:00:00.000Z' });
    });
});

describe('HOS-1996 dashboard free-branch decision', () => {
    const labels = { free: 'Gratuito', trial: 'En prueba', trialEndsOn: 'Hasta el {{date}}' };
    const formatDate = (iso: string) =>
        iso.startsWith('2026-12-02') ? '2 de diciembre de 2026' : null;
    const trial = (endsAt: string | null) => ({
        status: 'TRIAL_ACTIVE' as const,
        startedAt: '2026-11-02T17:48:40.000Z',
        endsAt,
        totalDays: 30,
        origins: { base: 30, promo: 0, support: 0, reopen: 0, uncovered: 0 }
    });

    it('shows En prueba with the end date for an active trial', () => {
        const card = resolveDashboardFreeCard({
            trialSummaries: [{ status: 'NONE' }, trial('2026-12-02T17:48:40.000Z')],
            labels,
            formatDate
        });
        expect(card).toEqual({ value: 'En prueba', statusText: 'Hasta el 2 de diciembre de 2026' });
    });

    it('falls back to Gratuito when every read failed', () => {
        const card = resolveDashboardFreeCard({ trialSummaries: [], labels, formatDate });
        expect(card).toEqual({ value: 'Gratuito', statusText: null });
    });

    it('shows no date line for a trial without an end date', () => {
        const card = resolveDashboardFreeCard({
            trialSummaries: [trial(null)],
            labels,
            formatDate
        });
        expect(card).toEqual({ value: 'En prueba', statusText: null });
    });
});

describe('HOS-2553 subscription card with every subscription', () => {
    const sub = (slug: string, status: string) => ({
        slug,
        name: slug.toUpperCase(),
        status,
        vertical: 'accommodation'
    });
    const planNames = { 'owner-basico': 'Básico' };

    it('lists the one declined subscription as a single plan with its exact status', () => {
        const stat = resolveDashboardPlanStat({
            plan: { ...plan, status: 'CHARGE_DECLINED' },
            activeSubscriptionsCount: 1,
            subscriptions: [sub('owner-basico', 'CHARGE_DECLINED')] as never,
            planNames
        });
        expect(stat).toEqual({ kind: 'single', label: 'Básico', statusKey: 'charge-declined' });
    });

    it('maps the waiting checkout to its own status key', () => {
        const stat = resolveDashboardPlanStat({
            plan: { ...plan, status: 'PENDING_AUTHORIZATION' },
            activeSubscriptionsCount: 1,
            planNames
        });
        expect(stat).toMatchObject({ kind: 'single', statusKey: 'pending-authorization' });
    });

    it('shows three subscriptions with plan and status and no "Ver todas"', () => {
        const stat = resolveDashboardPlanStat({
            plan: null,
            activeSubscriptionsCount: 3,
            subscriptions: [
                sub('owner-basico', 'ACTIVE'),
                sub('venue-pro', 'CHARGE_DECLINED'),
                sub('experience-basico', 'PENDING_AUTHORIZATION')
            ] as never,
            planNames
        });
        expect(stat).toEqual({
            kind: 'list',
            total: 3,
            activeCount: 1,
            pendingCount: 1,
            hasMore: false,
            rows: [
                { label: 'Básico', vertical: 'accommodation', statusKey: 'active' },
                { label: 'VENUE-PRO', vertical: 'accommodation', statusKey: 'charge-declined' },
                {
                    label: 'EXPERIENCE-BASICO',
                    vertical: 'accommodation',
                    statusKey: 'pending-authorization'
                }
            ]
        });
    });

    it('caps the list at three and offers "Ver todas" with four', () => {
        const stat = resolveDashboardPlanStat({
            plan: null,
            activeSubscriptionsCount: 4,
            subscriptions: ['a', 'b', 'c', 'd'].map((slug) => sub(slug, 'ACTIVE')) as never,
            planNames: {}
        });
        expect(stat).toMatchObject({
            kind: 'list',
            total: 4,
            activeCount: 4,
            pendingCount: 0,
            hasMore: true
        });
        expect(stat.kind === 'list' && stat.rows).toHaveLength(3);
    });

    it('keeps the count fallback for an API that predates the subscriptions field', () => {
        expect(
            resolveDashboardPlanStat({ plan: null, activeSubscriptionsCount: 2, planNames: {} })
        ).toEqual({ kind: 'multiple', count: 2 });
    });

    it('flags only the two unsettled statuses as needing action', () => {
        expect(statusNeedsAction({ statusKey: 'charge-declined' })).toBe(true);
        expect(statusNeedsAction({ statusKey: 'pending-authorization' })).toBe(true);
        expect(statusNeedsAction({ statusKey: 'active' })).toBe(false);
        expect(statusNeedsAction({ statusKey: 'grace-period' })).toBe(false);
    });

    it('narrows the action key to the two unsettled statuses and null otherwise', () => {
        expect(getActionStatusKey({ statusKey: 'charge-declined' })).toBe('charge-declined');
        expect(getActionStatusKey({ statusKey: 'pending-authorization' })).toBe(
            'pending-authorization'
        );
        expect(getActionStatusKey({ statusKey: 'active' })).toBeNull();
        expect(getActionStatusKey({ statusKey: 'grace-period' })).toBeNull();
    });
});

/** Read one locale namespace file as a plain object. */
function readLocale(locale: string, namespace: string): Record<string, unknown> {
    const file = path.resolve(
        __dirname,
        '../../../../../packages/i18n/src/locales',
        locale,
        `${namespace}.json`
    );
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

/** Walk a dotted key through a parsed locale object. */
function at(source: Record<string, unknown>, dotted: string): string {
    const value = dotted
        .split('.')
        .reduce<unknown>(
            (node, part) =>
                node && typeof node === 'object'
                    ? (node as Record<string, unknown>)[part]
                    : undefined,
            source
        );
    if (typeof value !== 'string') throw new Error(`Missing key ${dotted}`);
    return value;
}

describe('HOS-2553 declined sign-up action copy', () => {
    // A declined sign-up never started a plan, so the copy cannot threaten to take one away.
    const LOSE_PLAN = {
        es: /perder tu plan|plan siga activo/i,
        en: /lose your plan|plan stays active/i,
        pt: /perder seu plano|plano continue ativo/i
    } as const;
    const RETRY = { es: /intent/i, en: /try/i, pt: /tent/i } as const;
    // The host dashboard no longer carries a plan widget (D19), so the account card is
    // the one place this copy lives.
    const KEYS = [['account', 'pages.dashboard.stats.chargeDeclinedAction']] as const;

    it.each(
        (['es', 'en', 'pt'] as const).flatMap((locale) =>
            KEYS.map(([namespace, key]) => [locale, namespace, key] as const)
        )
    )('%s %s.%s offers a retry and does not speak of losing a plan', (locale, namespace, key) => {
        const copy = at(readLocale(locale, namespace), key);
        expect(copy).not.toMatch(LOSE_PLAN[locale]);
        expect(copy).toMatch(RETRY[locale]);
    });
});

describe('HOS-3460 account plan card with an agreed plan', () => {
    async function card(
        status: string,
        subscriptions: readonly unknown[] = [],
        {
            paymentMethod = 'CARD',
            nextChargeAt = null as string | null,
            showSubscriptionDates = false,
            declinedSignups = [] as readonly unknown[]
        } = {}
    ) {
        listMine.mockResolvedValue({ ok: true, data: { subscriptions, declinedSignups } });
        agreementsMine.mockResolvedValue({
            ok: true,
            data: {
                agreements: [
                    {
                        status: 'ACTIVE',
                        payer: {
                            status,
                            nextChargeAt,
                            graceEndsAt: null,
                            serviceEndsAt: null
                        },
                        version: {
                            paymentMethod,
                            lines: [{ vertical: 'venue', planName: 'Local acordado' }]
                        }
                    }
                ]
            }
        });
        const result = await resolvePlanStat({
            stats: { plan: null, activeSubscriptionsCount: 0, subscriptions: [] } as never,
            planNames: {},
            locale: 'es',
            t: createT('es'),
            showSubscriptionDates
        });
        if (!result) throw new Error('expected a plan card');
        const html = renderToStaticMarkup(createElement(Fragment, null, result.stat.value));
        return { ...result, html };
    }

    it('says «Plan acordado» with the private plan name, never free', async () => {
        const { html, viewAll } = await card('ACTIVE');

        expect(html).toContain('Local acordado');
        expect(html).toContain('Plan acordado');
        expect(html).not.toContain('Suspendid');
        expect(viewAll).toBe(false);
    });

    it('adds the payer state when the agreement is not simply active', async () => {
        const { html } = await card('SUSPENDED');

        expect(html).toContain(createT('es')('account.subscription.mine.status.SUSPENDED'));
    });

    it('lists it next to a subscription of another vertical', async () => {
        const { html, viewAll } = await card('ACTIVE', [
            {
                id: 's1',
                vertical: 'accommodation',
                status: 'ACTIVE',
                plan: { slug: 'x', name: 'Posada' }
            }
        ]);

        expect(html).toContain('Posada');
        expect(html).toContain('Local acordado');
        expect(viewAll).toBe(true);
    });

    it.each([
        ['CARD', true],
        ['MANUAL', false]
    ])('announces the next charge of a %s agreement: %s', async (paymentMethod, announced) => {
        const { stat } = await card('ACTIVE', [], {
            paymentMethod,
            nextChargeAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
            showSubscriptionDates: true
        });

        expect(stat.nextStep?.includes('cobro') ?? false).toBe(announced);
    });

    const t = createT('es');
    const held = (status: string, extra: Record<string, unknown> = {}) => ({
        id: status,
        vertical: 'accommodation',
        status,
        plan: { slug: 'x', name: 'Posada' },
        ...extra
    });

    const stat = (key: string) =>
        renderToStaticMarkup(
            createElement(Fragment, null, t(`account.pages.dashboard.stats.${key}` as never))
        );
    /** A declined signup as the server sends it: outside `subscriptions`. */
    const declined = {
        subscriptionId: 'declined-1',
        vertical: 'accommodation',
        plan: { slug: 'x', name: 'Posada' }
    };
    const grant = { vertical: 'venue', plan: { slug: 'g', name: 'Regalado' } };

    function expectDeclined(html: string) {
        expect(html).toContain(`Posada · ${stat('chargeDeclinedStatus')}`);
        expect(html).toContain(stat('chargeDeclinedAction'));
    }

    it('lists a declined signup next to an agreement', async () => {
        const { html, viewAll } = await card('ACTIVE', [], { declinedSignups: [declined] });

        expectDeclined(html);
        expect(viewAll).toBe(true);
    });

    async function withGrant({
        agreements,
        declinedSignups = []
    }: {
        readonly agreements: unknown;
        readonly declinedSignups?: readonly unknown[];
    }) {
        listMine.mockResolvedValue({
            ok: true,
            data: { subscriptions: [], permanentGrants: [grant], declinedSignups }
        });
        agreementsMine.mockResolvedValue(agreements);
        const result = await resolvePlanStat({
            stats: { plan: null, activeSubscriptionsCount: 0, subscriptions: [] } as never,
            planNames: {},
            locale: 'es',
            t
        });
        if (!result) throw new Error('expected a plan card');
        const html = renderToStaticMarkup(createElement(Fragment, null, result.stat.value));
        return { ...result, html };
    }

    it('lists a declined signup next to a permanent grant', async () => {
        const { html, viewAll } = await withGrant({
            agreements: { ok: true, data: { agreements: [] } },
            declinedSignups: [declined]
        });

        expectDeclined(html);
        expect(viewAll).toBe(true);
    });

    it('still shows a permanent grant when the agreements cannot be read', async () => {
        const { html } = await withGrant({ agreements: { ok: false } });

        expect(html).toContain('Regalado');
    });

    it('shows a declined signup, never «free», when the agreements cannot be read', async () => {
        listMine.mockResolvedValue({
            ok: true,
            data: { subscriptions: [], declinedSignups: [declined] }
        });
        agreementsMine.mockResolvedValue({ ok: false });

        const result = await resolvePlanStat({
            stats: { plan: null, activeSubscriptionsCount: 0, subscriptions: [] } as never,
            planNames: {},
            locale: 'es',
            t
        });

        expectDeclined(
            renderToStaticMarkup(createElement(Fragment, null, result?.stat.value as never))
        );
    });

    it.each([
        ['SUSPENDED', 'suspendedStatus', null],
        ['PENDING_AUTHORIZATION', 'pendingAuthorizationStatus', 'pendingAuthorizationAction']
    ])('keeps the %s state of a subscription next to it', async (status, label, action) => {
        const { html } = await card('ACTIVE', [held(status)]);

        const text = (key: string) =>
            renderToStaticMarkup(
                createElement(Fragment, null, t(`account.pages.dashboard.stats.${key}` as never))
            );
        expect(html).toContain(`Posada · ${text(label)}`);
        if (action) expect(html).toContain(text(action));
    });

    it('does not list a plan-change checkout as a second subscription', async () => {
        const { html } = await card('ACTIVE', [
            held('PENDING_AUTHORIZATION', { predecessorId: 's0' })
        ]);

        expect(html).not.toContain('Posada');
    });

    async function unread(stats: Record<string, unknown>) {
        listMine.mockResolvedValue({ ok: true, data: { subscriptions: [] } });
        agreementsMine.mockResolvedValue({ ok: false });
        return resolvePlanStat({
            stats: { plan: null, activeSubscriptionsCount: 0, ...stats } as never,
            planNames: {},
            locale: 'es',
            t
        });
    }

    it('says nothing, never «free», when the agreements cannot be read', async () => {
        expect(await unread({ subscriptions: [] })).toBeNull();
    });

    it('still shows the subscriptions when the agreements cannot be read', async () => {
        const row = { slug: 'x', name: 'Posada', status: 'ACTIVE', vertical: 'accommodation' };

        const result = await unread({
            plan: row,
            activeSubscriptionsCount: 1,
            subscriptions: [row]
        });

        expect(result?.stat.value).toBe('Posada');
    });
});
