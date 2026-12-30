/**
 * HOS-4281 (AC-F4-2.2): the edit screen of a moderation term shows the message of a field error,
 * whatever its shape.
 */
import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { Route } from '@/routes/_authed/plataforma/moderacion/terminos/$id_.edit';
import { setFieldErrors } from '../../helpers/captured-form';
import { mountListRoute } from '../mount-list-route';

vi.unmock('@tanstack/react-router');
vi.mock('@tanstack/react-form', async (importActual) => {
    const { captureForms } = await import('../../helpers/captured-form');
    return captureForms({ library: await importActual() });
});
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { readonly children: ReactNode }) => children
}));
vi.mock('@/features/content-moderation/hooks/useModerationTermQuery', () => {
    const term = { term: 'Original', kind: 'word', category: 'spam', severity: 0.9, enabled: true };
    return {
        useModerationTermDetail: () => ({ data: term, isLoading: false }),
        useUpdateModerationTerm: () => ({ mutateAsync: vi.fn(), isPending: false })
    };
});

it.each(['term', 'kind', 'category', 'severity'])('reads every error of %s', async (field) => {
    // Arrange
    vi.spyOn(Route, 'useParams').mockReturnValue({ id: 'term-1' });
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing term page');
    mountListRoute({
        path: '/plataforma/moderacion/terminos/term-1/edit',
        url: '/plataforma/moderacion/terminos/term-1/edit',
        validateSearch: () => ({}),
        component: () => (
            <ToastProvider>
                <Page />
            </ToastProvider>
        )
    });
    await screen.findByDisplayValue('Original');
    // Act
    setFieldErrors({ field, onChange: { message: 'Dato inválido' }, onBlur: 'Falta el dato' });
    // Assert
    expect(document.getElementById(field)?.parentElement).toHaveTextContent(
        'Dato inválido, Falta el dato'
    );
    expect(document.body).not.toHaveTextContent('[object Object]');
});
