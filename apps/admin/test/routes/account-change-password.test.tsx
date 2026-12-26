/**
 * What the change password screen tells the user after submitting (HOS-3913).
 * Success is a toast; a rejection stays in the form, next to what to correct.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentType, ReactNode } from 'react';
import { toast as sonnerToast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';

const { adminFetch, navigate } = vi.hoisted(() => ({ adminFetch: vi.fn(), navigate: vi.fn() }));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    useNavigate: () => navigate,
    useRouteContext: () => ({ passwordChangeRequired: false })
}));
vi.mock('@/components/layout/MainPageLayout', () => ({
    MainPageLayout: ({ children }: { readonly children: ReactNode }) => <div>{children}</div>
}));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch }));

import { Route } from '../../src/routes/_authed/account/security/change-password';

const KEY = 'admin-pages.me.changePassword';
const CURRENT = 'Old-pass-1!';
const NEXT = 'New-pass-2!';

function submitForm() {
    const Page = (Route as unknown as { options: { component: ComponentType } }).options.component;
    const { container } = render(
        <ToastProvider>
            <Page />
        </ToastProvider>
    );
    const fields = { currentPassword: CURRENT, newPassword: NEXT, confirmPassword: NEXT };
    for (const [id, value] of Object.entries(fields)) {
        fireEvent.change(container.querySelector(`#${id}`) as HTMLInputElement, {
            target: { value }
        });
    }
    fireEvent.click(screen.getByRole('button', { name: `${KEY}.submit` }));
}

const toasts = () => document.querySelectorAll('[data-sonner-toast]');

describe('change password result', () => {
    beforeEach(() => {
        adminFetch.mockReset();
        navigate.mockReset();
    });

    afterEach(async () => {
        await act(async () => {
            sonnerToast.dismiss();
            await new Promise((resolve) => setTimeout(resolve, 300));
        });
    });

    it('shows the success toast and leaves the screen', async () => {
        // Arrange
        adminFetch.mockResolvedValue(new Response('{}', { status: 200 }));

        // Act
        submitForm();

        // Assert
        const message = await screen.findByText(`${KEY}.success`);
        expect(message.closest('[data-sonner-toast]')).toHaveAttribute('data-type', 'success');
        expect(navigate).toHaveBeenCalledWith({ to: '/' });
        const body = adminFetch.mock.calls[0]?.[0].init.body as string;
        expect(JSON.parse(body)).toEqual({ currentPassword: CURRENT, newPassword: NEXT });
    });

    it('shows a rejection in the form, without a success toast or leaving', async () => {
        // Arrange
        adminFetch.mockResolvedValue(
            new Response(JSON.stringify({ error: { message: 'Rechazada por el servidor' } }), {
                status: 400
            })
        );

        // Act
        submitForm();

        // Assert
        expect(await screen.findByText('Rechazada por el servidor')).toBeInTheDocument();
        await waitFor(() =>
            expect(screen.getByRole('button', { name: `${KEY}.submit` })).toBeEnabled()
        );
        expect(toasts()).toHaveLength(0);
        expect(navigate).not.toHaveBeenCalled();
    });
});
