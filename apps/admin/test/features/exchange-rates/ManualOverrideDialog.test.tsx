/**
 * HOS-4278 (AC-F4-2.2): the manual rate shows the message of a field error, whatever its shape.
 */
import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ManualOverrideDialog } from '@/features/exchange-rates/components/ManualOverrideDialog';
import { setFieldErrors } from '../../helpers/captured-form';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.mock('@tanstack/react-form', async (importActual) => {
    const { captureForms } = await import('../../helpers/captured-form');
    return captureForms({ library: await importActual() });
});

it.each([
    ['a Zod issue', { message: 'Tiene que ser positiva' }],
    ['a text', 'Tiene que ser positiva']
])('shows the message of the rate when the error is %s', (_name, onChange) => {
    renderWithProviders(
        <ManualOverrideDialog
            open
            onOpenChange={vi.fn()}
            onSubmit={vi.fn()}
        />
    );

    setFieldErrors({ field: 'rate', onChange, onBlur: 'Otro error' });

    expect(screen.getByText('Tiene que ser positiva').parentElement).toContainElement(
        document.getElementById('rate')
    );
    expect(screen.queryByText(/Otro error/)).not.toBeInTheDocument();
});
