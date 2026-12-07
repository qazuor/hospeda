// @vitest-environment jsdom
import { PermissionEnum } from '@repo/schemas';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientsPanel } from '../components/ClientsPanel';
import { clientListItem, renderWithClient, translate, translatePlural } from './test-helpers';

const state = vi.hoisted(() => ({ permissions: [] as string[] }));
const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ locale: 'es-AR', t: translate, tPlural: translatePlural })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { children: React.ReactNode }) => <a href="/x">{children}</a>
}));

describe('HOS-2780 ClientsPanel', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockResolvedValue({
            status: 200,
            data: {
                success: true,
                data: { items: [clientListItem], oldestUntranslatedFactAgeSeconds: 7200 }
            }
        });
    });

    it('renders the delivery counts and the global age of the oldest fact', async () => {
        state.permissions = [PermissionEnum.INTEGRATION_CLIENT_VIEW];
        renderWithClient(<ClientsPanel />);

        const row = await screen.findByTestId('integration-clients-table-row');

        expect(within(row).getByTestId('integration-count-pending').textContent).toBe('3');
        expect(within(row).getByTestId('integration-count-failed').textContent).toBe('7');
        expect(within(row).getByTestId('integration-count-dead').textContent).toBe('2');
        expect(within(row).getByText('crm')).toBeTruthy();
        expect(screen.getByTestId('integration-oldest-fact').textContent).toContain('2 horas');
    });

    it('uses the singular unit when the oldest fact is exactly one hour old', async () => {
        state.permissions = [PermissionEnum.INTEGRATION_CLIENT_VIEW];
        fetchApi.mockResolvedValue({
            status: 200,
            data: {
                success: true,
                data: { items: [clientListItem], oldestUntranslatedFactAgeSeconds: 3600 }
            }
        });
        renderWithClient(<ClientsPanel />);
        await screen.findByTestId('integration-clients-table-row');

        const age = screen.getByTestId('integration-oldest-fact').textContent;
        expect(age).toContain('1 hora');
        expect(age).not.toContain('1 horas');
    });

    it('hides the new client button without INTEGRATION_CLIENT_MANAGE', async () => {
        state.permissions = [PermissionEnum.INTEGRATION_CLIENT_VIEW];
        renderWithClient(<ClientsPanel />);
        await screen.findByTestId('integration-clients-table-row');

        expect(screen.queryByTestId('integration-new-client')).toBeNull();
    });

    it('shows the new client button with INTEGRATION_CLIENT_MANAGE', async () => {
        state.permissions = [
            PermissionEnum.INTEGRATION_CLIENT_VIEW,
            PermissionEnum.INTEGRATION_CLIENT_MANAGE
        ];
        renderWithClient(<ClientsPanel />);

        const button = await screen.findByTestId('integration-new-client');

        expect(button.textContent).toBe('Nuevo cliente');
    });
});
