import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { ManualInstallmentsSection } from '@/features/billing-subscriptions/components/ManualInstallmentsSection';

vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => permissions }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({ to, children }: { readonly to: string; readonly children: string }) => (
        <a href={to}>{children}</a>
    )
}));

export const SUBSCRIPTION = '11111111-1111-4111-8111-111111111111';
export const INSTALLMENT = '22222222-2222-4222-8222-222222222222';
export const PERIOD = '2027-02-05T12:00:00Z';
export const PROOF = 'example-private-transfer-reference';
export const installment = {
    id: INSTALLMENT,
    periodStart: PERIOD,
    status: 'AWAITING',
    registeredBy: null,
    registeredAt: null,
    proofRef: null
};
export const previewIds = {
    subscriptionId: SUBSCRIPTION,
    manualPaymentId: INSTALLMENT,
    periodStart: PERIOD
};
export const fetchMock = vi.fn<(url: string, request: RequestInit) => Promise<Response>>();
const inspect = PermissionEnum.BILLING_SUBSCRIPTION_INSPECT;
let permissions: readonly PermissionEnum[];

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'http://api.test');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    permissions = [
        inspect,
        PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT,
        PermissionEnum.BILLING_DECLARE_MANUAL_UNPAID
    ];
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

export const ok = (data: unknown) => Response.json({ success: true, data });
export const reject = (reason: string) =>
    Response.json(
        { success: false, error: { code: 'ALREADY_EXISTS', message: PROOF, reason } },
        { status: 409 }
    );
export const posts = () => fetchMock.mock.calls.filter(([, request]) => request.method === 'POST');
export const listReads = () =>
    fetchMock.mock.calls.filter(([url]) => url.endsWith('/manual-payments'));
export function show({
    preview,
    post,
    admin = false,
    items = [installment],
    status = 'GRACE_PERIOD',
    paymentMethod = 'MANUAL'
}: {
    readonly preview?: unknown;
    readonly post?: () => Response | Promise<Response>;
    readonly admin?: boolean;
    readonly items?: readonly (typeof installment)[];
    readonly status?: 'ACTIVE' | 'GRACE_PERIOD' | 'SUSPENDED' | 'CANCELLED';
    readonly paymentMethod?: 'CARD' | 'MANUAL';
} = {}) {
    if (admin) permissions = [inspect];
    fetchMock.mockImplementation(async (url, request) => {
        if (url.endsWith('/manual-payments')) return ok(items);
        if (request.method === 'POST') return post?.() ?? ok(null);
        return preview instanceof Response ? preview : ok(preview);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidations = vi.spyOn(client, 'invalidateQueries');
    render(
        <QueryClientProvider client={client}>
            <ManualInstallmentsSection
                subject="Ana Pérez · Plan Pro"
                subscriptionId={SUBSCRIPTION}
                paymentMethod={paymentMethod}
                subscriptionStatus={status}
            />
        </QueryClientProvider>
    );
    return { client, invalidations };
}

export async function open(title: string) {
    fireEvent.click(await screen.findByRole('button', { name: title }));
    return within(await screen.findByRole('dialog', { name: title }));
}

export async function confirmation(dialog: ReturnType<typeof within>) {
    const button = dialog.getByRole('button', { name: 'Confirmar' });
    await waitFor(() => expect(button).toBeEnabled());
    return button;
}
