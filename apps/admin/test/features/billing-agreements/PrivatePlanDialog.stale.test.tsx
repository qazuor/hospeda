/** The private plan editor when a launch reached the plan after it was opened (AC-17.3). */
import type { PrivatePlanListResponse } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PrivatePlanDialog } from '@/features/billing-agreements/components/private-plan/PrivatePlanDialog';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { options, PLAN, privatePlan, VERSION } from './private-plan-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));

type Plan = PrivatePlanListResponse['plans'][number];
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
const NOTICE = /El plan cambió desde que abriste el editor/;
const server: { plan: Plan } = { plan: privatePlan };

const withVersion = (patch: Partial<Plan['currentVersion']>): Plan => ({
    ...privatePlan,
    currentVersion: { ...privatePlan.currentVersion, ...patch }
});
const launched = {
    limit: () =>
        withVersion({
            limits: [
                ...privatePlan.currentVersion.limits,
                { key: 'max_photos_per_accommodation', value: 5 }
            ]
        }),
    feature: () =>
        withVersion({
            entitlements: [
                ...privatePlan.currentVersion.entitlements,
                { key: 'publish_accommodations', planQuota: null }
            ]
        })
};

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    server.plan = privatePlan;
    http.mockReset();
    http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
        if (init.method === 'POST') return response({ planId: PLAN, planVersionId: VERSION });
        if (url.includes('/options?')) return response(options);
        return response({ plans: [server.plan] });
    });
});

const reads = () =>
    http.mock.calls.filter(
        ([input]) => input.init.method !== 'POST' && !input.url.includes('/options?')
    );
const writes = () => http.mock.calls.filter(([input]) => input.init.method === 'POST');
async function show() {
    renderWithProviders(
        <PrivatePlanDialog
            vertical={privatePlan.vertical}
            plan={privatePlan}
            onClose={vi.fn()}
            onSaved={vi.fn()}
        />
    );
    await screen.findByLabelText('Veinte fotos');
    await waitFor(() => expect(reads()).toHaveLength(1));
}
const tick = async () => {
    await act(async () => {
        fireEvent.click(screen.getByLabelText(/Confirmo la publicación/));
    });
    await waitFor(() => expect(reads()).toHaveLength(2));
};

describe('PrivatePlanDialog stale notice', () => {
    it.each([
        'limit',
        'feature'
    ] as const)('warns before saving that a new %s would be dropped, without blocking', async (kind) => {
        await show();
        expect(screen.queryByText(NOTICE)).toBeNull();
        server.plan = launched[kind]();

        await tick();

        expect(await screen.findByText(NOTICE)).toBeInTheDocument();
        expect(writes()).toHaveLength(0);
        const save = screen.getByRole('button', { name: 'Publicar plan' });
        expect(save).toBeEnabled();
        await act(async () => {
            fireEvent.submit(save.closest('form') as HTMLFormElement);
        });
        await waitFor(() => expect(writes()).toHaveLength(1));
    });

    it('warns when the launch was already there at the first read', async () => {
        server.plan = launched.limit();
        await show();

        expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    });

    it('stays quiet when nothing changed', async () => {
        await show();

        await tick();

        expect(screen.queryByText(NOTICE)).toBeNull();
    });

    it('stays quiet about a complement that staff dropped', async () => {
        await show();
        fireEvent.click(screen.getByLabelText('Veinte fotos'));
        fireEvent.click(screen.getByLabelText('Destacado'));

        await tick();

        expect(screen.queryByText(NOTICE)).toBeNull();
    });

    it('stays quiet about a new key that staff already added to the draft', async () => {
        await show();
        fireEvent.click(screen.getByRole('button', { name: 'Agregar limit' }));
        const keys = screen.getAllByLabelText('Clave');
        fireEvent.change(keys[keys.length - 1] as HTMLElement, {
            target: { value: 'max_photos_per_accommodation' }
        });
        const values = screen.getAllByLabelText('Valor');
        fireEvent.change(values[values.length - 1] as HTMLElement, { target: { value: '5' } });
        server.plan = launched.limit();

        await tick();

        expect(screen.queryByText(NOTICE)).toBeNull();
    });

    it('stays quiet about a key that staff removed', async () => {
        await show();
        fireEvent.click(screen.getByLabelText('Destacado'));
        fireEvent.click(screen.getAllByRole('button', { name: 'Quitar' })[0] as HTMLElement);

        await tick();

        expect(screen.queryByText(NOTICE)).toBeNull();
    });

    it('stays quiet when a selected complement already sends the new key', async () => {
        const opened = withVersion({
            entitlements: [],
            limits: [],
            ownEntitlements: [],
            ownLimits: []
        });
        server.plan = opened;
        renderWithProviders(
            <PrivatePlanDialog
                vertical={privatePlan.vertical}
                plan={opened}
                onClose={vi.fn()}
                onSaved={vi.fn()}
            />
        );
        await screen.findByLabelText('Veinte fotos');
        await waitFor(() => expect(reads()).toHaveLength(1));
        server.plan = privatePlan;

        await tick();

        expect(screen.queryByText(NOTICE)).toBeNull();
    });
});
