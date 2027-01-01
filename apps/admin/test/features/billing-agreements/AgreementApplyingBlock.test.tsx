import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { agreementDetail } from './detail-fixture';

vi.unmock('@/hooks/use-translations');
const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<Record<string, unknown>>()),
    Link: ({ children }: { children: ReactNode }) => <span>{children}</span>
}));
beforeEach(() => {
    http.mockReset();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});

describe('A6.23 applying through the detail screen', () => {
    it.each([
        'apply',
        'abandon'
    ] as const)('confirms %s, addresses the pending version and keeps the result after rereading', async (action) => {
        const detail = agreementDetail();
        detail.status = 'ACTIVE';
        const version = detail.versions[0]!;
        version.status = 'APPLYING';
        version.changeKind = 'DECREASE';
        detail.payer = {
            subscriptionId: '77777777-7777-4777-8777-777777777777',
            status: 'ACTIVE',
            nextChargeAt: null,
            graceEndsAt: null,
            serviceEndsAt: null,
            endsIfScheduledAt: null
        };
        let writes = 0;
        http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
            if (init.method === 'POST') {
                writes++;
                expect(url).toContain(`/versions/${version.versionId}/${action}`);
                if (action === 'apply' && writes === 1)
                    return Response.json(
                        {
                            success: false,
                            error: {
                                code: 'CONFLICT',
                                reason: 'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
                                details: { providerAmountMinor: 12300 }
                            }
                        },
                        { status: 409 }
                    );
                if (action === 'apply')
                    expect(JSON.parse(String(init.body))).toEqual({
                        confirmResendOverAmountMinor: 12300
                    });
                version.status = action === 'apply' ? 'ACTIVE' : 'FAILED';
                return Response.json({
                    success: true,
                    data: { versionId: version.versionId, status: version.status }
                });
            }
            return Response.json({ success: true, data: detail });
        });
        render(
            <QueryClientProvider
                client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
            >
                <AgreementDetailScreen agreementId={detail.agreementId} />
            </QueryClientProvider>
        );
        fireEvent.click(
            await screen.findByRole('button', {
                name: action === 'apply' ? 'Reintentar la baja' : 'Abandonar la baja'
            })
        );
        expect(writes).toBe(0);
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        if (action === 'apply') {
            expect(await screen.findByText(/El proveedor informa.*123/)).toBeVisible();
            fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        }
        expect(
            await within(screen.getByRole('dialog')).findByText(
                action === 'apply'
                    ? 'El nuevo precio quedó confirmado.'
                    : 'La baja quedó abandonada.'
            )
        ).toBeVisible();
        expect(writes).toBe(action === 'apply' ? 2 : 1);
    });
});
