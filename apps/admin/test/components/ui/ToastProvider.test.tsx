/**
 * ToastProvider over sonner (HOS-3901, AC-F1-6.1 and AC-F1-6.2). The real
 * library renders here, so the assertions read what the user would see.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { toast as sonnerToast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    type Toast,
    ToastProvider,
    type ToastVariant,
    useToast
} from '@/components/ui/ToastProvider';
import { buildCspDirectives } from '@/lib/csp-helpers';
import { showErrorToast, showInfoToast, showSuccessToast } from '@/lib/errors';

// The global setup mocks this hook to echo keys; the close label is asserted in Spanish.
vi.unmock('@/hooks/use-translations');

/** Longer than sonner's own exit animation. */
const EXIT_MS = 1000;

function Trigger({ toast }: { readonly toast: Toast }) {
    const { addToast } = useToast();
    return (
        <button
            type="button"
            onClick={() => addToast(toast)}
        >
            avisar
        </button>
    );
}

function advance(ms: number) {
    act(() => {
        vi.advanceTimersByTime(ms);
    });
}

function show(toast: Toast) {
    render(
        <ToastProvider>
            <Trigger toast={toast} />
        </ToastProvider>
    );
    fireEvent.click(screen.getByText('avisar'));
    advance(50);
}

function toastElement(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-sonner-toast]');
}

describe('ToastProvider', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        act(() => {
            sonnerToast.dismiss();
            vi.advanceTimersByTime(EXIT_MS);
        });
        vi.useRealTimers();
    });

    it.each<ToastVariant>([
        'success',
        'error',
        'warning',
        'info',
        'default'
    ])('shows a %s toast through sonner, with title and message apart', (variant) => {
        // Act
        show({ title: 'Título', message: 'Mensaje', variant });

        // Assert
        const element = toastElement();
        expect(element?.dataset.type).toBe(variant === 'default' ? undefined : variant);
        expect(element?.querySelector('[data-title]')?.textContent).toBe('Título');
        expect(element?.querySelector('[data-description]')?.textContent).toBe('Mensaje');
    });

    it('uses the message as the heading when there is no title', () => {
        // Act
        show({ message: 'Guardado' });

        // Assert
        expect(toastElement()?.querySelector('[data-title]')?.textContent).toBe('Guardado');
        expect(toastElement()?.querySelector('[data-description]')).toBeNull();
    });

    it.each<ToastVariant>(['success', 'info'])('closes a %s toast after 5 seconds', (variant) => {
        // Arrange
        show({ message: 'Guardado', variant });

        // Act + Assert
        advance(4800);
        expect(toastElement()?.dataset.removed).toBe('false');
        advance(200 + EXIT_MS);
        expect(toastElement()).toBeNull();
    });

    it('keeps an error until the user closes it, even with a duration', () => {
        // Arrange
        show({ message: 'No se guardó', variant: 'error', durationMs: 8000 });

        // Act + Assert
        advance(10 * 60 * 1000);
        expect(toastElement()?.dataset.removed).toBe('false');

        fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
        advance(EXIT_MS);
        expect(toastElement()).toBeNull();
    });

    it('honours the duration of a toast that is not an error', () => {
        // Arrange
        show({ message: 'Listo', variant: 'success', durationMs: 9000 });

        // Act + Assert
        advance(8000);
        expect(toastElement()?.dataset.removed).toBe('false');
        advance(1000 + EXIT_MS);
        expect(toastElement()).toBeNull();
    });

    it('serves the global bridge used outside React', () => {
        // Arrange
        render(<ToastProvider>contenido</ToastProvider>);

        // Act
        act(() => {
            showErrorToast({
                error: new Error('x'),
                title: 'Falló',
                description: 'Detalle',
                report: false
            });
        });
        advance(50);

        // Assert
        expect(toastElement()?.dataset.type).toBe('error');
        expect(toastElement()?.querySelector('[data-title]')?.textContent).toBe('Falló');
        expect(toastElement()?.querySelector('[data-description]')?.textContent).toBe('Detalle');
        advance(60_000);
        expect(toastElement()?.dataset.removed).toBe('false');
    });

    it.each([
        ['showSuccessToast', showSuccessToast],
        ['showInfoToast', showInfoToast]
    ])('keeps a %s notice on screen for 5 seconds', (_name, showNotice) => {
        // Arrange
        render(<ToastProvider>contenido</ToastProvider>);
        act(() => showNotice('Listo'));
        advance(50);

        // Act + Assert
        advance(4800);
        expect(toastElement()?.dataset.removed).toBe('false');
        advance(200 + EXIT_MS);
        expect(toastElement()).toBeNull();
    });

    it('hydrates the server markup without a mismatch', () => {
        // Arrange
        const tree = <ToastProvider>contenido</ToastProvider>;
        const container = document.createElement('div');
        vi.stubGlobal('document', undefined);
        vi.stubGlobal('window', undefined);
        try {
            const html = renderToString(tree);
            vi.unstubAllGlobals();
            container.innerHTML = html;
        } finally {
            vi.unstubAllGlobals();
        }
        const onRecoverableError = vi.fn();
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        // Act
        let root: ReturnType<typeof hydrateRoot> | undefined;
        act(() => {
            root = hydrateRoot(container, tree, { onRecoverableError });
        });

        // Assert
        expect(container.textContent).toContain('contenido');
        expect(onRecoverableError).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        consoleError.mockRestore();
        act(() => root?.unmount());
    });

    it('is allowed by the panel CSP to inject its inline styles', () => {
        // Act
        const styleSrc = buildCspDirectives({ nonce: 'n', sentryDsn: '' })
            .split('; ')
            .find((directive) => directive.startsWith('style-src'));

        // Assert: a nonce or a hash here would make browsers ignore 'unsafe-inline'.
        expect(styleSrc).toContain("'unsafe-inline'");
        expect(styleSrc).not.toMatch(/'nonce-|'sha/);
    });
});
