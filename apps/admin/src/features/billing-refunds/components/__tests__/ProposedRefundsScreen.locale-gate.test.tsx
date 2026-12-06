// @vitest-environment jsdom
/**
 * HOS-2788: while the live profile that may change the panel language is loading, the proposed
 * refunds screen must not paint its copy in the provisional (session) language.
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminLocaleProvider } from '@/contexts/admin-locale-context';
import { ProposedRefundsScreen } from '../ProposedRefundsScreen';

const profile = vi.hoisted(() => ({ isPending: true }));

vi.mock('@/hooks/use-user-profile', () => ({
    useUserProfile: () => ({ data: undefined, isPending: profile.isPending })
}));
vi.mock('@/lib/locale', () => ({ getSupportedLocales: () => ['es', 'en', 'pt'] }));
vi.mock('@/env', () => ({ env: { VITE_DEFAULT_LOCALE: 'es' } }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => ['billing.refund'],
    useHasPermission: () => true
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('../../hooks/useProposedRefunds', () => ({
    useProposedRefunds: () => ({
        isLoading: false,
        isError: false,
        data: { items: [], pagination: { page: 1, pageSize: 50, total: 0, totalPages: 1 } },
        refetch: vi.fn()
    })
}));
vi.mock('../StuckRefundsWorkspace', () => ({ StuckRefundsWorkspace: () => null }));

const renderScreen = () =>
    render(
        <AdminLocaleProvider
            userId="u1"
            initialLanguage="es"
        >
            <ProposedRefundsScreen />
        </AdminLocaleProvider>
    );

describe('HOS-2788 ProposedRefundsScreen locale gate', () => {
    it('paints no copy while the profile is pending', () => {
        profile.isPending = true;
        renderScreen();

        expect(screen.getByTestId('locale-pending')).toBeInTheDocument();
        expect(screen.queryByTestId('proposed-refunds-empty')).toBeNull();
    });

    it('paints the screen once the profile has loaded', () => {
        profile.isPending = false;
        renderScreen();

        expect(screen.queryByTestId('locale-pending')).toBeNull();
        expect(screen.getByTestId('proposed-refunds-empty')).toBeInTheDocument();
    });
});
