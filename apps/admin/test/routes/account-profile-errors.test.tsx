/**
 * HOS-4281 (AC-F4-2.2): the profile shows the message of a field error, whatever its shape. The
 * wiring of the screen is checked in `account-profile.test.ts`.
 */
import { ProfileEditSchema } from '@repo/schemas';
import { fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/cuenta/perfil';
import { mountListRoute } from '../features/mount-list-route';
import { setFieldErrors } from '../helpers/captured-form';

vi.unmock('@tanstack/react-router');
vi.mock('@tanstack/react-form', async (importActual) => {
    const { captureForms } = await import('../helpers/captured-form');
    return captureForms({ library: await importActual() });
});
vi.mock('@/components/layout/MainPageLayout', () => ({
    MainPageLayout: ({ children }: { readonly children: ReactNode }) => children
}));
vi.mock('@/hooks/use-auth', () => ({
    useUserDisplayName: () => 'Ana Gomez',
    useUserInitials: () => 'AG'
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-user-profile', () => {
    const profile = { displayName: 'Ana Gomez', firstName: 'Ana', lastName: 'Gomez' };
    return {
        useUserProfile: () => ({ data: profile, isLoading: false, error: null, refetch: vi.fn() }),
        useUpdateUserProfile: () => ({ mutateAsync: vi.fn(), isPending: false })
    };
});

describe('the errors of the profile fields are read as text (HOS-4281)', () => {
    beforeEach(async () => {
        mountListRoute({
            path: '/cuenta/perfil',
            url: '/cuenta/perfil',
            component: Route.options.component,
            validateSearch: () => ({})
        });
        await screen.findByDisplayValue('Gomez');
    });

    it.each([
        'displayName',
        'firstName',
        'lastName',
        'phone',
        'avatarUrl',
        'bio'
    ])('shows the message of a Zod issue under %s', (field) => {
        setFieldErrors({ field, onChange: { message: 'Dato inválido' }, onBlur: 'Otro error' });
        expect(screen.getByText('Dato inválido').parentElement).toContainElement(
            document.getElementById(field)
        );
        expect(document.body).not.toHaveTextContent('[object Object]');
        expect(screen.queryByText(/Otro error/)).not.toBeInTheDocument();
    });

    it('still shows the message of its own validator', async () => {
        const tooLong = 'x'.repeat(101);
        const input = screen.getByDisplayValue('Ana Gomez');
        fireEvent.change(input, { target: { value: tooLong } });
        fireEvent.blur(input);
        const message =
            ProfileEditSchema.shape.displayName.safeParse(tooLong).error?.issues[0]?.message;
        expect(message).toBeTruthy();
        expect(await screen.findByText(String(message))).toBeInTheDocument();
    });
});
