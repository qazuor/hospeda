// @vitest-environment jsdom
/**
 * HOS-2788: while the live profile that may change the panel language is loading, the revocation
 * screen must not paint its copy in the provisional (session) language.
 */

import { PermissionEnum } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AdminLocaleProvider } from '@/contexts/admin-locale-context';
import { SubscriptionRevocationScreen } from '../SubscriptionRevocationScreen';

const profile = vi.hoisted(() => ({ isPending: true }));

vi.mock('@/hooks/use-user-profile', () => ({
    useUserProfile: () => ({ data: undefined, isPending: profile.isPending })
}));
vi.mock('@/lib/locale', () => ({ getSupportedLocales: () => ['es', 'en', 'pt'] }));
vi.mock('@/env', () => ({ env: { VITE_DEFAULT_LOCALE: 'es' } }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => [PermissionEnum.BILLING_CANCEL_SUBSCRIPTION]
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('../RevocationOpenRefunds', () => ({ RevocationOpenRefunds: () => null }));
vi.mock('../../hooks/useSubscriptionStatus', () => ({
    useSubscriptionStatus: () => ({ data: undefined, isLoading: false })
}));
vi.mock('../../hooks/useSubscriptionRevocation', () => ({
    useSubscriptionRevocationPreview: () => ({
        isLoading: true,
        isFetching: true,
        error: null,
        data: undefined,
        refetch: vi.fn()
    }),
    useRevokeSubscriptionMutation: () => ({ mutateAsync: vi.fn(), isPending: false })
}));

const SUBSCRIPTION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const renderScreen = () =>
    render(
        <AdminLocaleProvider
            userId="u1"
            initialLanguage="es"
        >
            <SubscriptionRevocationScreen subscriptionId={SUBSCRIPTION_ID} />
        </AdminLocaleProvider>
    );

describe('HOS-2788 SubscriptionRevocationScreen locale gate', () => {
    it('paints no copy while the profile is pending', () => {
        profile.isPending = true;
        renderScreen();

        expect(screen.getByTestId('locale-pending')).toBeInTheDocument();
        expect(screen.queryByTestId('subscription-revocation-screen')).toBeNull();
        expect(screen.queryByTestId('subscription-revocation-loading')).toBeNull();
    });

    it('paints the screen once the profile has loaded', () => {
        profile.isPending = false;
        renderScreen();

        expect(screen.queryByTestId('locale-pending')).toBeNull();
        expect(screen.getByTestId('subscription-revocation-screen')).toBeInTheDocument();
    });
});
