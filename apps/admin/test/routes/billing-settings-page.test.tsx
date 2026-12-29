import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BillingSettingsPage } from '@/routes/_authed/clientes/ajustes-de-cobro';

vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>
}));
vi.mock('@/features/billing-signup-freeze/components/SignupFreezeCard', () => ({
    SignupFreezeCard: () => <div data-testid="signup-freeze-card" />
}));
vi.mock('@/features/billing-addon-freeze/components/AddonPurchasesFreezeCard', () => ({
    AddonPurchasesFreezeCard: () => <div data-testid="addon-purchases-freeze-card" />
}));

vi.mock('@/features/billing-provider-watch/components/ProviderWatchAuthorizationCard', () => ({
    ProviderWatchAuthorizationCard: () => <div data-testid="provider-watch-authorization-card" />
}));

vi.mock('@/features/billing-provider-watch/components/ProviderWatchShapesCard', () => ({
    ProviderWatchShapesCard: () => <div data-testid="provider-watch-shapes-card" />
}));

describe('billing settings freeze controls', () => {
    it('shows the independent signup and addon purchase freeze cards', () => {
        render(<BillingSettingsPage />);
        expect(screen.getByTestId('signup-freeze-card')).toBeInTheDocument();
        expect(screen.getByTestId('addon-purchases-freeze-card')).toBeInTheDocument();
        expect(screen.getByTestId('provider-watch-authorization-card')).toBeInTheDocument();
        expect(screen.getByTestId('provider-watch-shapes-card')).toBeInTheDocument();
    });
});
