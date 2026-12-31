import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/cuenta/seguridad';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: request }));
vi.mock('@/components/layout/MainPageLayout', () => ({
    MainPageLayout: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));
vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: unknown) => ({ options }),
    Link: () => null
}));

beforeEach(() => request.mockReset());

function openConfirmation() {
    const Page = Route.options.component!;
    render(<Page />);
    expect(screen.getByText('Otras sesiones')).toBeVisible();
    expect(
        screen.getByText('Cerrá la sesión en todos los demás navegadores y dispositivos.')
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar las demás sesiones' }));
    expect(request).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(
        within(dialog).getByText(
            'Vas a tener que volver a ingresar en los otros dispositivos. Esta sesión sigue abierta.'
        )
    ).toBeVisible();
    return () => fireEvent.click(within(dialog).getByRole('button', { name: 'Confirmar cierre' }));
}

it.each([
    [1, 'Cerramos 1 sesión.'],
    [3, 'Cerramos 3 sesiones.']
])('closes other sessions only after confirmation and reports %i', async (revokedCount, text) => {
    request.mockResolvedValueOnce({ data: { data: { revokedCount } } });
    openConfirmation()();
    expect(await screen.findByRole('status')).toHaveTextContent(text);
    expect(request).toHaveBeenCalledExactlyOnceWith({
        path: '/api/v1/admin/auth/sessions/revoke-others',
        method: 'POST'
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('keeps the confirmation open on error and reports zero after retrying', async () => {
    request
        .mockRejectedValueOnce(new Error('Request failed'))
        .mockResolvedValueOnce({ data: { data: { revokedCount: 0 } } });
    const confirm = openConfirmation();
    confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'No se pudieron cerrar las sesiones. Intentá de nuevo.'
    );
    expect(screen.getByRole('dialog')).toBeVisible();
    confirm();
    expect(await screen.findByRole('status')).toHaveTextContent(
        'No había otras sesiones abiertas.'
    );
    expect(request).toHaveBeenCalledTimes(2);
});
