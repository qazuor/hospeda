import es from '@repo/i18n/locales/es/admin-billing.json';
import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReferralsScreen } from '../ReferralsScreen';

const state = vi.hoisted(() => ({ permissions: [] as string[] }));
const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/components/entity-form/fields/entity-selects/NamedEntitySelectField', () => ({
    NamedEntitySelectField: ({
        onChange,
        value
    }: {
        onChange: (id: string) => void;
        value?: string;
    }) => (
        <button
            type="button"
            onClick={() => onChange(base.referrerUserId)}
        >
            {value ? 'host@example.test' : 'Elegir persona'}
        </button>
    )
}));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        locale: 'es-AR',
        t: (key: string) =>
            key
                .split('.')
                .slice(1)
                .reduce((value: any, part) => value?.[part], es),
        tPlural: (key: string, count: number) => {
            const parts = key.split('.').slice(1);
            const leaf = parts.pop();
            const parent = parts.reduce((value: any, part) => value?.[part], es);
            return String(parent?.[`${leaf}_${count === 1 ? 'one' : 'other'}`]).replace(
                '{{count}}',
                String(count)
            );
        }
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const base = {
    referrerUserId: '11111111-1111-4111-8111-111111111111',
    referrerEmail: 'host@example.test',
    refereeUserId: '22222222-2222-4222-8222-222222222222',
    refereeEmail: 'guest@example.test',
    code: 'ABC123',
    firstChargeAt: null,
    qualifiedAt: null,
    rewardedAt: null,
    voidedAt: null,
    voidedReason: null,
    voidedBy: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    reward: null
};
const qualified = {
    ...base,
    id: '33333333-3333-4333-8333-333333333333',
    status: 'QUALIFIED',
    reward: {
        id: '44444444-4444-4444-8444-444444444444',
        kind: 'COURTESY_MONTH',
        status: 'PENDING_APPLICATION',
        months: 1,
        lastRefusalReason: null,
        needsReview: false,
        appliedAt: null,
        voidedAt: null
    }
};
const rewarded = {
    ...base,
    id: '55555555-5555-4555-8555-555555555555',
    status: 'REWARDED',
    reward: { ...qualified.reward, id: '66666666-6666-4666-8666-666666666666', status: 'APPLIED' }
};
const stuck = {
    ...base,
    id: '77777777-7777-4777-8777-777777777777',
    status: 'QUALIFIED',
    reward: {
        ...qualified.reward,
        id: '88888888-8888-4888-8888-888888888888',
        lastRefusalReason: 'STUCK_IN_FLIGHT:TRIAL:ACCOMMODATION:n1',
        needsReview: true
    }
};
const program = {
    rewardMonths: 1,
    holdDays: 30,
    annualCapMonths: 6,
    cookieDays: 30,
    enabled: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    updatedBy: null
};

function renderScreen() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <TestScreen />
        </QueryClientProvider>
    );
}

function TestScreen() {
    const [id, setId] = useState<string>();
    return (
        <ReferralsScreen
            referrerUserId={id}
            onReferrerChange={setId}
        />
    );
}

describe('HOS-3059 ReferralsScreen', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        state.permissions = [PermissionEnum.BILLING_MANAGE_REFERRALS];
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            if (path.includes('/program')) return { data: { data: program } };
            return {
                data: {
                    data: {
                        items: [qualified, rewarded],
                        pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 }
                    }
                }
            };
        });
    });

    it('renders nothing and calls no endpoint without the permission', () => {
        state.permissions = [PermissionEnum.BILLING_MANAGE_PROMO_CODES];
        renderScreen();
        expect(screen.queryByTestId('referrals-screen')).not.toBeInTheDocument();
        expect(screen.queryByTestId('referral-program-card')).not.toBeInTheDocument();
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('offers void only where the API allows it', async () => {
        renderScreen();
        const rows = await screen.findAllByTestId('referral-row');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toHaveTextContent('Calificado');
        expect(rows[0]).toHaveTextContent('Mes de cortesía, 1 mes');
        expect(rows[1]).toHaveTextContent('Premiado');
        expect(screen.getAllByTestId('referral-void')).toHaveLength(1);
        expect(screen.getAllByTestId('referral-reward-void')).toHaveLength(1);
        fireEvent.click(screen.getByTestId('referral-void'));
        expect(await screen.findByTestId('referral-void-dialog')).toBeInTheDocument();
    });

    it('shows the needs-review badge only on a stuck reward', async () => {
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            if (path.includes('/program')) return { data: { data: program } };
            return {
                data: {
                    data: {
                        items: [qualified, stuck],
                        pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 }
                    }
                }
            };
        });
        renderScreen();
        const rows = await screen.findAllByTestId('referral-row');
        expect(rows[0]).not.toHaveTextContent('Requiere revisión');
        expect(screen.getAllByTestId('referral-needs-review')).toHaveLength(1);
        const badge = screen.getByTestId('referral-needs-review');
        expect(rows[1]).toContainElement(badge);
        expect(badge).toHaveTextContent('Requiere revisión');
        expect(badge).toHaveAttribute('title', expect.stringContaining('Revisá en MercadoPago'));
    });

    it('HOS-3105: offers mark applied and retry only on a stuck pending reward', async () => {
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            if (path.includes('/program')) return { data: { data: program } };
            return {
                data: {
                    data: {
                        items: [qualified, rewarded, stuck],
                        pagination: { page: 1, pageSize: 20, total: 3, totalPages: 1 }
                    }
                }
            };
        });
        renderScreen();
        const rows = await screen.findAllByTestId('referral-row');
        const markApplied = screen.getAllByTestId('referral-reward-mark-applied');
        const retry = screen.getAllByTestId('referral-reward-retry');
        expect(markApplied).toHaveLength(1);
        expect(retry).toHaveLength(1);
        expect(rows[2]).toContainElement(markApplied[0] as HTMLElement);
        expect(rows[2]).toContainElement(retry[0] as HTMLElement);
        fireEvent.click(retry[0] as HTMLElement);
        const dialog = await screen.findByTestId('referral-stuck-dialog');
        expect(dialog).toHaveTextContent('Reintentar premio');
    });

    it('sends the status filter and selected referrer id to the list endpoint', async () => {
        renderScreen();
        await screen.findAllByTestId('referral-row');
        fireEvent.change(screen.getByTestId('referral-filter-status'), {
            target: { value: 'QUALIFIED' }
        });
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith(
                expect.objectContaining({ path: expect.stringContaining('status=QUALIFIED') })
            )
        );
        expect(screen.queryByPlaceholderText('UUID del usuario')).not.toBeInTheDocument();
        const lastList = fetchApi.mock.calls
            .map(([arg]) => arg.path as string)
            .filter((path) => !path.includes('/program'))
            .at(-1);
        expect(lastList).not.toContain('referrerUserId');
        fireEvent.click(screen.getByRole('button', { name: 'Elegir persona' }));
        expect(screen.getByRole('button', { name: 'host@example.test' })).toBeInTheDocument();
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith(
                expect.objectContaining({
                    path: expect.stringContaining(`referrerUserId=${base.referrerUserId}`)
                })
            )
        );
    });
});
