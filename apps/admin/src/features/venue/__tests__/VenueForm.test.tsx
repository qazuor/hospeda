// @vitest-environment jsdom
/**
 * @file VenueForm.test.tsx
 * Unit tests for `VenueForm` (SPEC-239 T-059).
 *
 * Covers:
 *  - Renders all required fields
 *  - Shows validation error on empty submit
 *  - Calls onSubmit with valid data
 *  - Calls onCancel when Cancel is clicked
 *  - Cancel is absent when onCancel is not provided
 *  - Submit button shows loading label when isPending
 *  - Custom submitLabel overrides default
 *  - All type options are rendered
 *  - All price range options are rendered
 *  - Submit is disabled while isPending
 */

import { VenueTypeEnum } from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { VenueForm } from '../components/VenueForm';

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => {
            if (!key.startsWith('admin-entities.venue.types.')) return key;
            const labels: Record<string, string> = {
                RESTAURANT: 'Restaurante',
                BAR: 'Bar',
                CAFE: 'Café',
                PARRILLA: 'Parrilla',
                CERVECERIA: 'Cervecería',
                HELADERIA: 'Heladería',
                PANADERIA: 'Panadería',
                ROTISERIA: 'Rotisería',
                FOOD_TRUCK: 'Food Truck',
                PUB: 'Pub',
                BOLICHE: 'Boliche'
            };
            return labels[key.split('.').at(-1) ?? ''] ?? key;
        }
    })
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderForm(overrides?: Partial<React.ComponentProps<typeof VenueForm>>) {
    const defaultOnSubmit = vi.fn();
    render(
        <VenueForm
            onSubmit={defaultOnSubmit}
            {...overrides}
        />
    );
    return { onSubmit: overrides?.onSubmit ?? defaultOnSubmit };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VenueForm — rendering', () => {
    it('should render the name field', () => {
        renderForm();
        expect(screen.getByPlaceholderText(/Ej: La Parrilla/i)).toBeInTheDocument();
    });

    it('should render the summary field', () => {
        renderForm();
        expect(screen.getByPlaceholderText(/Resumen corto/i)).toBeInTheDocument();
    });

    it('should render the description field', () => {
        renderForm();
        expect(screen.getByPlaceholderText(/Descripción completa/i)).toBeInTheDocument();
    });

    it('should render the type select with options', () => {
        renderForm();
        const select = screen.getByRole('combobox', { name: /tipo de establecimiento/i });
        expect(select).toBeInTheDocument();
        expect(screen.getAllByText('Restaurante').length).toBeGreaterThan(0);
        expect(screen.getByText('Bar')).toBeInTheDocument();
        expect(screen.getByText('Café')).toBeInTheDocument();
        expect(screen.getByText('Parrilla')).toBeInTheDocument();
        expect(screen.getByText('Cervecería')).toBeInTheDocument();
        expect(screen.getByText('Pub')).toBeInTheDocument();
        expect(screen.getByText('Boliche')).toBeInTheDocument();
        const values = Array.from(select.querySelectorAll('option'))
            .map((option) => option.value)
            .filter(Boolean);
        expect(values).toHaveLength(Object.values(VenueTypeEnum).length);
        expect(values.sort()).toEqual([...Object.values(VenueTypeEnum)].sort());
    });

    it('shows the selected venue type description below the type selector', () => {
        renderForm({ defaultValues: { type: VenueTypeEnum.BOLICHE } });
        expect(
            screen.getByText('admin-entities.venue.typeDescriptions.BOLICHE')
        ).toBeInTheDocument();
    });

    it('should render the price range select with all options', () => {
        renderForm();
        expect(screen.getByText('Económico ($)')).toBeInTheDocument();
        expect(screen.getByText('Intermedio ($$)')).toBeInTheDocument();
        expect(screen.getByText('Elevado ($$$)')).toBeInTheDocument();
        expect(screen.getByText('Premium ($$$$)')).toBeInTheDocument();
    });

    it('should not render a menu URL field (HOS-1874)', () => {
        renderForm();
        expect(
            screen.queryByPlaceholderText(/https:\/\/tu-restaurante\.com/i)
        ).not.toBeInTheDocument();
        expect(document.querySelector('input[name="menuUrl"]')).toBeNull();
    });

    it('should render the destination ID field', () => {
        renderForm();
        expect(screen.getByPlaceholderText(/UUID del destino/i)).toBeInTheDocument();
    });

    it('should render the owner ID field', () => {
        renderForm();
        expect(screen.getByPlaceholderText(/UUID del propietario/i)).toBeInTheDocument();
    });

    it('should render the submit button with default label', () => {
        renderForm();
        expect(screen.getByRole('button', { name: 'Guardar' })).toBeInTheDocument();
    });

    it('should render Cancel button when onCancel is provided', () => {
        renderForm({ onCancel: vi.fn() });
        expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    });

    it('should NOT render Cancel button when onCancel is not provided', () => {
        renderForm();
        expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument();
    });

    it('should use a custom submitLabel', () => {
        renderForm({ submitLabel: 'Crear gastronomía' });
        expect(screen.getByRole('button', { name: 'Crear gastronomía' })).toBeInTheDocument();
    });

    it('should show saving label when isPending', () => {
        renderForm({ isPending: true });
        expect(screen.getByRole('button', { name: /Guardando/i })).toBeInTheDocument();
    });

    it('should disable submit while isPending', () => {
        renderForm({ isPending: true });
        expect(screen.getByRole('button', { name: /Guardando/i })).toBeDisabled();
    });
});

describe('VenueForm — interaction', () => {
    it('should call onCancel when Cancel is clicked', async () => {
        const user = userEvent.setup({ delay: null });
        const onCancel = vi.fn();
        renderForm({ onCancel });

        await user.click(screen.getByRole('button', { name: 'Cancelar' }));

        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('should call onSubmit with valid data', async () => {
        const onSubmit = vi.fn().mockResolvedValue(undefined);

        // Pre-fill required fields via defaultValues to avoid intermediate validation errors.
        // Must be a valid RFC 4122 UUID: Zod v4 validates version nibble [1-8] and variant nibble [89ab].
        renderForm({
            onSubmit,
            defaultValues: {
                name: 'La Parrilla de Juan',
                type: 'RESTAURANT' as never,
                destinationId: 'a1b2c3d4-e5f6-4789-8abc-def012345678',
                // H-88: `owner_id` is NOT NULL in the database, so a listing
                // without one is not a valid create — that is the payload that
                // used to reach Postgres and come back as a bare 500.
                ownerId: 'b2c3d4e5-f6a7-4890-9bcd-ef0123456789'
            }
        });

        // Use fireEvent.submit on the form element directly — this is more reliable than
        // clicking the submit button in jsdom when TanStack Form uses async handleSubmit.
        const form = screen.getByRole('form', { name: /formulario de gastronomía/i });
        fireEvent.submit(form);

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1), { timeout: 3000 });
    });

    it('should submit without a menuUrl key (HOS-1874)', async () => {
        const onSubmit = vi.fn().mockResolvedValue(undefined);

        renderForm({
            onSubmit,
            defaultValues: {
                name: 'La Parrilla de Juan',
                type: 'RESTAURANT' as never,
                destinationId: 'a1b2c3d4-e5f6-4789-8abc-def012345678',
                ownerId: 'b2c3d4e5-f6a7-4890-9bcd-ef0123456789'
            }
        });

        const form = screen.getByRole('form', { name: /formulario de gastronomía/i });
        fireEvent.submit(form);

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1), { timeout: 3000 });
        const payload = onSubmit.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(payload).not.toHaveProperty('menuUrl');
    });

    // ── H-88 regression ─────────────────────────────────────────────────────
    //
    // The admin create endpoint answered 500 DATABASE_ERROR for every
    // submission: `owner_id` is NOT NULL with no default, and the form
    // advertised the field as optional ("UUID del propietario (opcional)"). The
    // operator had nothing to act on — the error named no field, and the one
    // they had to fill in did not look required. The form must refuse the
    // submit itself rather than let the database reject it.
    it('does NOT submit without an owner, and names the missing field (H-88)', async () => {
        const onSubmit = vi.fn();

        renderForm({
            onSubmit,
            defaultValues: {
                name: 'La Parrilla de Juan',
                type: 'RESTAURANT' as never,
                destinationId: 'a1b2c3d4-e5f6-4789-8abc-def012345678'
                // ownerId deliberately absent
            }
        });

        const form = screen.getByRole('form', { name: /formulario de gastronomía/i });
        fireEvent.submit(form);

        await waitFor(() => {
            expect(screen.queryByText(/propietario/i)).toBeTruthy();
        });
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('marks the owner field as required in the accessibility tree (H-88)', () => {
        renderForm({ onSubmit: vi.fn() });

        const ownerField = screen.getByPlaceholderText('UUID del propietario');
        expect(ownerField).toHaveAttribute('aria-required', 'true');
    });

    it('should show error alert when Zod validation fails (empty name)', async () => {
        const user = userEvent.setup({ delay: null });
        const onSubmit = vi.fn();
        renderForm({ onSubmit });

        // Clear name and submit
        const nameField = screen.getByPlaceholderText(/Ej: La Parrilla/i);
        await user.clear(nameField);
        await user.click(screen.getByRole('button', { name: 'Guardar' }));

        await waitFor(() => {
            // Either a global alert or field error should appear
            const alert =
                screen.queryByRole('alert') ?? screen.queryByText(/requerido|inválid|invalid/i);
            expect(alert).toBeTruthy();
        });

        expect(onSubmit).not.toHaveBeenCalled();
    });
});
