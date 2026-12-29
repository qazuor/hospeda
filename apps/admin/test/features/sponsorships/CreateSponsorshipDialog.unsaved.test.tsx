import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { CreateSponsorshipDialog } from '@/features/sponsorships/components/CreateSponsorshipDialog';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: async () => ({ data: { data: { items: [] } } }) }));

function Editor() {
    const [open, setOpen] = useState(true);
    return (
        <CreateSponsorshipDialog
            open={open}
            onOpenChange={setOpen}
        />
    );
}

it.each(['cancel', 'escape'])('guards a sponsorship draft when dismissed via %s', (method) => {
    render(
        <QueryClientProvider client={new QueryClient()}>
            <ToastProvider>
                <Editor />
            </ToastProvider>
        </QueryClientProvider>
    );
    const slug = screen.getByLabelText('Slug (opcional)');
    fireEvent.change(slug, { target: { value: 'my-draft' } });
    if (method === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
    else fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Cambios sin guardar');
    fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
    expect(slug).toHaveValue('my-draft');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Descartar y salir' }));
    expect(screen.queryByRole('dialog')).toBeNull();
});
