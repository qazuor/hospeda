/**
 * @file account-settings-partial-save.test.tsx
 * @description HOS-3226: saving a preference or a notification toggle sends
 * only what the user changed, so an account that never chose a theme or a
 * language stays that way.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAddToast, mockMutate, profile } = vi.hoisted(() => ({
    mockAddToast: vi.fn(),
    mockMutate: vi.fn(),
    profile: { current: { settings: {} as Record<string, unknown> } }
}));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: Record<string, unknown>) => ({ options })
}));
vi.mock('@/components/layout/MainPageLayout', () => ({
    MainPageLayout: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ user: { id: 'u-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: mockAddToast }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));
vi.mock('@/hooks/use-user-profile', () => ({
    useUserProfile: () => ({
        data: profile.current,
        isLoading: false,
        isError: false,
        refetch: vi.fn()
    }),
    useUpdateUserSettings: () => ({ mutate: mockMutate, isPending: false })
}));

import { Route as NotificationsRoute } from '../../src/routes/_authed/account/notifications';
import { Route as PreferencesRoute } from '../../src/routes/_authed/account/preferences';

/** Renders the page component of a mocked file route. */
function renderRoute(route: unknown) {
    const Page = (route as { options: { component: ComponentType } }).options.component;
    return render(<Page />);
}

beforeEach(() => {
    mockAddToast.mockReset();
    mockMutate.mockReset();
    profile.current = { settings: {} };
});

describe('account preferences (HOS-3226)', () => {
    it('shows light as the web theme when none is saved', () => {
        renderRoute(PreferencesRoute);

        const [webLight] = screen.getAllByRole('button', {
            name: 'admin-pages.settings.appearance.light'
        });

        expect(webLight?.className).toContain('border-primary');
    });

    it.each([
        ['web theme', 'admin-pages.settings.appearance.dark', 0, { themeWeb: 'dark' }],
        ['admin theme', 'admin-pages.settings.appearance.dark', 1, { themeAdmin: 'dark' }],
        ['web language', 'admin-pages.settings.language.pt', 0, { languageWeb: 'pt' }]
    ])('saving the %s sends only that field', (_label, name, index, expected) => {
        renderRoute(PreferencesRoute);

        const button = screen.getAllByRole('button', { name: new RegExp(`^${name}`) })[index];
        fireEvent.click(button as HTMLElement);

        expect(mockMutate).toHaveBeenCalledTimes(1);
        expect(mockMutate.mock.calls[0]?.[0]).toStrictEqual(expected);
    });

    it('offers a language picker only for the web', () => {
        renderRoute(PreferencesRoute);
        expect(
            screen.getAllByRole('group', {
                name: 'admin-pages.settings.language.interfaceLanguage'
            })
        ).toHaveLength(1);
    });
});

describe('account notifications (HOS-3226)', () => {
    it('sends only the notifications object', () => {
        profile.current = {
            settings: {
                notifications: {
                    enabled: true,
                    allowEmails: true,
                    allowSms: false,
                    allowPush: false
                }
            }
        };
        renderRoute(NotificationsRoute);

        fireEvent.click(
            screen.getByRole('switch', {
                name: 'admin-pages.settings.notifications.emailNotifications'
            })
        );

        expect(mockMutate).toHaveBeenCalledTimes(1);
        expect(mockMutate.mock.calls[0]?.[0]).toStrictEqual({
            notifications: {
                enabled: true,
                allowEmails: false,
                allowSms: false,
                allowPush: false
            }
        });
    });
});

describe('account save notices (HOS-3913)', () => {
    type Callbacks = { readonly onSuccess: () => void; readonly onError: (e: Error) => void };

    it.each([
        [
            'preferences',
            PreferencesRoute,
            () =>
                screen.getAllByRole('button', {
                    name: /^admin-pages\.settings\.appearance\.dark/
                })[0]
        ],
        [
            'notifications',
            NotificationsRoute,
            () =>
                screen.getByRole('switch', {
                    name: 'admin-pages.settings.notifications.emailNotifications'
                })
        ]
    ])('%s reports the result with the common toast', (_label, route, getControl) => {
        // Arrange
        renderRoute(route);
        fireEvent.click(getControl() as HTMLElement);
        const callbacks = mockMutate.mock.calls[0]?.[1] as Callbacks;

        // Act
        act(() => {
            callbacks.onSuccess();
            callbacks.onError(new Error('x'));
        });

        // Assert
        expect(mockAddToast.mock.calls).toEqual([
            [{ message: 'admin-pages.settings.settingsSaved', variant: 'success' }],
            [{ message: 'admin-pages.settings.settingsSaveError', variant: 'error' }]
        ]);
    });
});
