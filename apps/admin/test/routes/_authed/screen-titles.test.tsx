/**
 * HOS-4180: what the screens actually draw as their title. The two with more than one heading are
 * drawn with data and with a load error, so a wrong name in either branch fails.
 */
import { screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../helpers/render-with-providers';

const state = vi.hoisted(() => ({ failed: false }));
const loadError = new Error('load failed');

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: unknown) => ({ options }),
    redirect: vi.fn(),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { children: ReactNode }) => <span>{children}</span>
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <div>{children}</div>
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => <div>{children}</div>
}));
vi.mock('@/features/partners/components/PartnerForm', () => ({ PartnerForm: () => null }));
vi.mock('@/features/partners/hooks/usePartnerQuery', () => ({
    useCreatePartnerMutation: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('@/features/ai-settings', async (importActual) => ({
    ...(await importActual<Record<string, unknown>>()),
    useAiSettingsQuery: () => ({
        data: state.failed ? undefined : { value: { providers: {}, features: {} } },
        isLoading: false,
        error: state.failed ? loadError : null
    }),
    useAiCredentialsQuery: () => ({ data: [] }),
    useUpdateAiSettingsMutation: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('@/hooks/use-platform-setting', () => ({
    usePlatformSetting: () => ({
        data: state.failed ? undefined : { row: { value: [] }, legacyValue: null },
        isLoading: false,
        isError: state.failed
    }),
    useUpdatePlatformSetting: () => ({ mutate: vi.fn(), isPending: false })
}));
vi.mock('@/lib/nav/menu-labels', async (importActual) => ({
    ...(await importActual<typeof import('@/lib/nav/menu-labels')>()),
    createActionTitle: ({ id }: { id: string }) => `name of ${id}`
}));

import { Route as AiSettingsRoute } from '@/routes/_authed/ai/settings';
import { Route as NewPartnerRoute } from '@/routes/_authed/partners/new';
import { Route as AnnouncementsRoute } from '@/routes/_authed/platform/critical/announcements/index';

const draw = (route: unknown): void => {
    const Page = (route as { options: { component: ComponentType } }).options.component;
    renderWithProviders(<Page />);
};

describe('screen titles as drawn', () => {
    beforeEach(() => {
        state.failed = false;
    });

    it.each([
        ['with data', false],
        ['when the load fails', true]
    ])(
        'AI settings is «Ajustes» %s',
        (_name, failed) => {
            state.failed = failed;
            draw(AiSettingsRoute);
            const titles = screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent);
            expect(titles).toEqual(['Ajustes']);
            expect(document.querySelectorAll('form')).toHaveLength(failed ? 0 : 1);
        },
        20_000
    );

    it.each([
        ['with data', false],
        ['when the load fails', true]
    ])('the global announcements say «Avisos globales» in both headings %s', (_name, failed) => {
        state.failed = failed;
        draw(AnnouncementsRoute);
        const titles = screen.getAllByRole('heading').map((h) => h.textContent);
        expect(titles).toEqual(['Avisos globales', 'Avisos globales']);
        expect(screen.queryAllByText(/announcements\.list\.error/)).toHaveLength(failed ? 1 : 0);
    });

    it('the new partner form takes the name of its create action', () => {
        draw(NewPartnerRoute);
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('name of newPartner');
    });
});
