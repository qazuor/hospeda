import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route as TermRoute } from '@/routes/_authed/plataforma/moderacion/terminos/$id_.edit';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { updateProfile, updateTerm, navigate } = vi.hoisted(() => ({
    updateProfile: vi.fn(),
    updateTerm: vi.fn(),
    navigate: vi.fn()
}));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: object) => ({
        options,
        useParams: () => ({ id: 'term-1' })
    }),
    useNavigate: () => navigate,
    useBlocker: () => ({ status: 'idle' }),
    Link: () => null
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@/components/layout/MainPageLayout', () => ({
    MainPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-auth', () => ({
    useUserDisplayName: () => 'Ana Gomez',
    useUserInitials: () => 'AG'
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/hooks/use-user-profile', () => {
    const profile = { displayName: 'Ana Gomez', firstName: 'Ana', lastName: 'Gomez' };
    return {
        useUserProfile: () => ({ data: profile, isLoading: false, error: null, refetch: vi.fn() }),
        useUpdateUserProfile: () => ({ mutateAsync: updateProfile, isPending: false })
    };
});
vi.mock('@/features/content-moderation/hooks/useModerationTermQuery', async (original) => {
    const term = {
        id: 'term-1',
        term: 'spam',
        kind: 'word',
        category: 'spam',
        severity: 0.5,
        enabled: true
    };
    return {
        ...(await original<object>()),
        useModerationTermDetail: () => ({ data: term, isLoading: false }),
        useUpdateModerationTerm: () => ({ mutateAsync: updateTerm, isPending: false })
    };
});

import { Route as ProfileRoute } from '@/routes/_authed/cuenta/perfil';

const control = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement;
const type = (name: string, value: string) =>
    fireEvent.change(control(name), { target: { value } });
const save = () =>
    fireEvent.click(document.querySelector('button[type="submit"]') as HTMLButtonElement);
const page = (route: unknown) =>
    (route as { options: { component: React.ComponentType } }).options.component;

beforeEach(() => {
    updateProfile.mockReset();
    updateTerm.mockReset();
    navigate.mockReset();
});

describe.each([
    {
        screenName: 'profile',
        route: ProfileRoute,
        send: updateProfile,
        field: 'displayName',
        bad: 'x'.repeat(101),
        good: 'Ana G',
        body: expect.objectContaining({ displayName: 'Ana G', lastName: 'Gomez' })
    },
    {
        screenName: 'moderation term',
        route: TermRoute,
        send: updateTerm,
        field: 'term',
        bad: '',
        good: 'scam',
        body: {
            id: 'term-1',
            data: { term: 'scam', kind: 'word', category: 'spam', severity: 0.5, enabled: true }
        }
    }
])('$screenName form', ({ route, send, field, bad, good, body }) => {
    it('names the refused field, focuses it and does not save', async () => {
        const Page = page(route);
        renderWithProviders(<Page />);
        type(field, bad);
        save();
        expect(await screen.findByRole('alert')).toBeVisible();
        await waitFor(() => expect(control(field)).toHaveFocus());
        expect(control(field)).toHaveAttribute('aria-invalid', 'true');
        expect(control(field)).toHaveAccessibleDescription();
        expect(send).not.toHaveBeenCalled();
    });

    it('keeps the draft when the server refuses, then sends the exact body', async () => {
        send.mockRejectedValueOnce(new Error('Raw API error')).mockResolvedValue({});
        const Page = page(route);
        renderWithProviders(<Page />);
        type(field, good);
        save();
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(control(field).value).toBe(good);
        save();
        await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
        expect(send).toHaveBeenLastCalledWith(body);
    });
});
