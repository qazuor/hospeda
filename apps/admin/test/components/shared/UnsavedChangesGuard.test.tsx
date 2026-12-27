/**
 * UnsavedChangesGuard (HOS-3924, AC-F1-7.1 and AC-F1-7.2), mounted on a real
 * router with a browser history: the blocking and the `beforeunload` listener
 * both belong to the router, so a mocked `useBlocker` would prove neither.
 */

import {
    createBrowserHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';

// The global setup mocks both; this suite needs the real router and the real copy.
vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');

const form = { dirty: false, saving: false };

function EditScreen() {
    const [name, setName] = useState('');
    return (
        <>
            <input
                aria-label="Nombre"
                value={name}
                onChange={(event) => {
                    form.dirty = true;
                    setName(event.target.value);
                }}
            />
            <UnsavedChangesGuard
                isDirty={() => form.dirty}
                isSaving={() => form.saving}
            />
        </>
    );
}

async function renderEditScreen() {
    window.history.replaceState(null, '', '/editar');
    const rootRoute = createRootRoute({ component: () => <Outlet /> });
    const editRoute = createRoute({
        getParentRoute: () => rootRoute,
        path: '/editar',
        validateSearch: (search: Record<string, unknown>) => ({ tab: search.tab }),
        component: EditScreen
    });
    const listRoute = createRoute({
        getParentRoute: () => rootRoute,
        path: '/lista',
        component: () => <p>La lista</p>
    });
    const router = createRouter({
        routeTree: rootRoute.addChildren([editRoute, listRoute]),
        history: createBrowserHistory()
    });
    render(<RouterProvider router={router as never} />);
    await screen.findByLabelText('Nombre');

    const go = async (href: string) => {
        await act(async () => {
            router.history.push(href);
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    };
    return { router, go };
}

function type(value: string) {
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value } });
}

/** Whether the browser would ask before closing the tab. */
function asksBeforeUnload(): boolean {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
}

describe('UnsavedChangesGuard', () => {
    let destroyHistory: (() => void) | undefined;

    beforeEach(() => {
        form.dirty = false;
        form.saving = false;
        // jsdom has no scrolling; the router restores it on every navigation.
        vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    });

    afterEach(() => {
        destroyHistory?.();
        destroyHistory = undefined;
        vi.restoreAllMocks();
    });

    async function setup() {
        const screenUnderTest = await renderEditScreen();
        destroyHistory = () => screenUnderTest.router.history.destroy();
        return screenUnderTest;
    }

    it('asks before leaving with changes, and «Seguir editando» keeps them', async () => {
        // Arrange
        const { router, go } = await setup();
        type('Ana');

        // Act
        await go('/lista');

        // Assert
        expect(await screen.findByText('Cambios sin guardar')).toBeInTheDocument();
        expect(
            screen.getByText(
                'Tenés cambios que todavía no guardaste. Si salís ahora los vas a perder.'
            )
        ).toBeInTheDocument();

        fireEvent.click(screen.getByText('Seguir editando'));
        await waitFor(() => expect(screen.queryByText('Cambios sin guardar')).toBeNull());
        expect(router.state.location.pathname).toBe('/editar');
        expect(screen.getByLabelText('Nombre')).toHaveValue('Ana');
    });

    it('leaves on «Descartar y salir»', async () => {
        // Arrange
        const { go } = await setup();
        type('Ana');
        await go('/lista');

        // Act
        fireEvent.click(await screen.findByText('Descartar y salir'));

        // Assert
        expect(await screen.findByText('La lista')).toBeInTheDocument();
    });

    it('does not block without changes', async () => {
        // Arrange
        const { go } = await setup();

        // Act
        await go('/lista');

        // Assert
        expect(await screen.findByText('La lista')).toBeInTheDocument();
    });

    it('does not block the navigation of a save in flight', async () => {
        // Arrange
        const { go } = await setup();
        type('Ana');
        form.saving = true;

        // Act
        await go('/lista');

        // Assert
        expect(await screen.findByText('La lista')).toBeInTheDocument();
    });

    it('reads the state when navigating, not when rendering', async () => {
        // Arrange: a save that cleans the form and navigates before any render.
        const { go } = await setup();
        type('Ana');
        form.dirty = false;

        // Act
        await go('/lista');

        // Assert
        expect(await screen.findByText('La lista')).toBeInTheDocument();
    });

    it('does not block a change of search params on the same path', async () => {
        // Arrange
        const { router, go } = await setup();
        type('Ana');

        // Act
        await go('/editar?tab=2');

        // Assert
        await waitFor(() => expect(router.state.location.search).toEqual({ tab: 2 }));
        expect(screen.queryByText('Cambios sin guardar')).toBeNull();
        expect(screen.getByLabelText('Nombre')).toHaveValue('Ana');
    });

    it('makes the browser ask on close or reload only with changes', async () => {
        // Arrange
        await setup();

        // Act + Assert
        expect(asksBeforeUnload()).toBe(false);
        type('Ana');
        expect(asksBeforeUnload()).toBe(true);
    });
});
