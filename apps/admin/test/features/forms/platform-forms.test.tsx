import newsletter from '@repo/i18n/locales/es/admin-newsletter.json';
import pages from '@repo/i18n/locales/es/admin-pages.json';
import { applyDynamicBlockDefaults, PermissionEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicBlockConfigPanel } from '@/components/newsletter/dynamic-block/DynamicBlockConfigPanel';
import { AccessLinksPage } from '@/features/public-stats/components/AccessLinksPage';
import { PublicStatsAdminPage } from '@/features/public-stats/components/PublicStatsAdminPage';
import { WhatsAppSpendSettingsForm } from '@/features/whatsapp-spend/components/WhatsAppSpendSettingsForm';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/selects/DestinationSelect', () => ({ DestinationSelect: () => null }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE],
    useHasPermission: () => true
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    Link: () => null
}));

const renderWithClient = (ui: ReactElement) =>
    render(<QueryClientProvider client={createTestQueryClient()}>{ui}</QueryClientProvider>);
const serverFailure = () => new ApiError('boom', { status: 500 });
const control = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement;
const type = (element: Element, value: string) => fireEvent.change(element, { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

/** Reads answer empty; every write fails. */
function serveReads(writes: () => Promise<never> = () => Promise.reject(serverFailure())) {
    vi.mocked(fetchApi).mockImplementation(async ({ path, method }) => {
        if (method && method !== 'GET' && !path.includes('/preview')) return writes();
        if (path.includes('/access-links')) {
            return { data: { data: { items: [] } }, status: 200 };
        }
        return { data: { data: null }, status: 200 };
    });
}

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe('newsletter dynamic block', () => {
    const config = applyDynamicBlockDefaults({
        config: {
            blockKey: 'k-abcd1234',
            entityType: 'ACCOMMODATION' as never,
            source: 'newest' as never,
            count: 4
        },
        dynamicBlockCount: 1
    });

    it('focuses the refused number and does not save', async () => {
        const onSave = vi.fn();
        renderWithClient(
            <DynamicBlockConfigPanel
                selection={{ blockKey: 'k-abcd1234', ifBelowMinManual: false, config }}
                dynamicBlockCount={1}
                onSave={onSave}
            />
        );
        type(control('minItems'), '9');
        click(newsletter.dynamicBlock.save);
        await waitFor(() => expect(control('minItems')).toHaveFocus());
        expect(control('minItems')).toHaveAccessibleDescription(
            newsletter.dynamicBlock.invalidField
        );
        expect(onSave).not.toHaveBeenCalled();
    });
});

describe('WhatsApp spend settings', () => {
    const copy = pages.whatsappSpend.form;
    const input = (id: string) => document.getElementById(id) as HTMLInputElement;

    it('marks the unreadable field, then keeps the draft when saving fails', async () => {
        const onSave = vi.fn().mockRejectedValue(serverFailure());
        renderWithClient(
            <WhatsAppSpendSettingsForm
                stored={null}
                onSave={onSave}
            />
        );
        type(input('spend-thresholds'), 'mucho');
        click(copy.save);
        await waitFor(() => expect(input('spend-thresholds')).toHaveFocus());
        expect(input('spend-thresholds')).toHaveAccessibleDescription(copy.result.thresholds);
        expect(onSave).not.toHaveBeenCalled();

        type(input('spend-thresholds'), '10; 5');
        type(input('spend-recipients'), 'a@example.test');
        click(copy.save);
        expect(await screen.findByRole('alert')).toHaveTextContent(copy.result.failed);
        expect(input('spend-thresholds').value).toBe('10; 5');
        expect(onSave).toHaveBeenCalledWith({
            thresholdsMicroUsd: [5_000_000, 10_000_000],
            pricesMicroUsd: {},
            recipients: ['a@example.test']
        });
    });
});

describe('public stats access link', () => {
    const copy = pages.publicStats.links;

    it('refuses a blank name, then keeps it after a failure and asks before closing', async () => {
        serveReads();
        renderWithClient(<AccessLinksPage />);
        fireEvent.click(screen.getByTestId('new-link'));
        click(copy.create);
        await waitFor(() => expect(control('label')).toHaveFocus());
        expect(control('label')).toHaveAttribute('aria-invalid', 'true');

        type(control('label'), 'Hotel Sol');
        click(copy.create);
        expect(await screen.findByText(copy.createError)).toBeVisible();
        expect(control('label').value).toBe('Hotel Sol');
        const post = vi.mocked(fetchApi).mock.calls.find(([call]) => call.method === 'POST');
        expect(post?.[0].body).toEqual({ label: 'Hotel Sol', expiresInDays: 30 });
    });
});

describe('public stats settings', () => {
    const copy = pages.publicStats;

    it('keeps the draft and shows the failure inside the confirmation', async () => {
        serveReads();
        renderWithClient(<PublicStatsAdminPage />);
        fireEvent.click(await screen.findByTestId('public-stats-visible-visitors'));
        fireEvent.click(screen.getByTestId('public-stats-save'));
        fireEvent.click(await screen.findByRole('button', { name: copy.confirm }));
        expect(await screen.findByTestId('public-stats-save-error')).toHaveTextContent(
            copy.saveError
        );
        expect(screen.getByTestId('public-stats-visible-visitors')).toBeInTheDocument();
        const patch = vi.mocked(fetchApi).mock.calls.find(([call]) => call.method === 'PATCH');
        expect(patch?.[0].body).toMatchObject({
            value: { metrics: { visitors: { visible: true, minimum: 0 } } }
        });
    });
});
