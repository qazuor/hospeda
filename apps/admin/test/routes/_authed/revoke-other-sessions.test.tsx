import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/cuenta/seguridad';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: request }));
vi.mock('@/components/layout/MainPageLayout', () => ({
    MainPageLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, params?: { count: number }) => (params ? `${key}: ${params.count}` : key)
    })
}));
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: unknown) => ({ options }),
    Link: () => null
}));

it('closes other sessions only after confirmation and displays the returned count', async () => {
    request.mockResolvedValue({ data: { data: { revokedCount: 3 } } });
    const Page = Route.options.component!;
    render(<Page />);
    fireEvent.click(
        screen.getByRole('button', { name: 'admin-pages.security.revokeOthers.title' })
    );
    expect(request).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    fireEvent.click(
        within(dialog).getByRole('button', { name: 'admin-pages.security.revokeOthers.confirm' })
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
        'admin-pages.security.revokeOthers.result: 3'
    );
    expect(request).toHaveBeenCalledExactlyOnceWith({
        path: '/api/v1/admin/auth/sessions/revoke-others',
        method: 'POST'
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
