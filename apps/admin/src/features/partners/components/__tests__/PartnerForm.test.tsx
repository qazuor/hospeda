/**
 * PartnerForm — regression tests for the silent submit (H-161).
 *
 * THE PROPERTY UNDER TEST IS THAT A REQUEST LEAVES, not that the form renders.
 * The bug this file exists for produced a form that looked entirely healthy:
 * the submit button was enabled, `checkValidity()` answered true, no field went
 * `aria-invalid`, the console stayed clean — and no PUT was ever emitted. Four
 * save attempts through three different input methods all landed on that same
 * nothing. So every test here asserts on `onSubmit`, the callback that carries
 * the request, and never on markup that was already correct while the bug was
 * live.
 *
 * Two independent defects meet in that silence and each gets its own test:
 *
 * 1. A hand-written `planId` validator demanded a value the schema declared
 *    `.nullable().optional()`, so editing ANY partner was blocked before the
 *    submit handler ran. (The plan selector and the `plan_id` column were
 *    removed with the old billing, HOS-1419; the property still holds: a
 *    production partner saves.)
 * 2. `form.handleSubmit()` resolves normally when a field validator refuses, so
 *    the abort had no channel at all. Even a legitimately invalid form must say
 *    so — a save that neither succeeds nor complains is worse than one that
 *    fails loudly.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { setFieldErrors } from '../../../../../test/helpers/captured-form';
import type { PartnerFormProps } from '../PartnerForm';
import { PartnerForm } from '../PartnerForm';

vi.mock('@tanstack/react-form', async (importActual) => {
    const { captureForms } = await import('../../../../../test/helpers/captured-form');
    return captureForms({ library: await importActual() });
});

const NGO_TYPE_ID = 'f2336000-0000-4000-8000-000000000020';
const MEDIA_TYPE_ID = 'f2336000-0000-4000-8000-000000000040';
const LEGACY_TYPE_ID = 'f2336000-0000-4000-8000-000000000090';

/** The admin catalog as the API answers it: ordered by weight, all lifecycle states. */
const CATALOG = [
    { id: NGO_TYPE_ID, slug: 'ngo', nameI18n: { es: 'ONG' }, lifecycleState: 'ACTIVE' },
    { id: MEDIA_TYPE_ID, slug: 'media', nameI18n: { es: 'Medio' }, lifecycleState: 'ACTIVE' },
    { id: LEGACY_TYPE_ID, slug: 'legacy', nameI18n: { es: 'Antiguo' }, lifecycleState: 'INACTIVE' }
];

const guard = vi.hoisted(() => ({ isDirty: undefined as undefined | (() => boolean) }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        guard.isDirty = isDirty;
        return null;
    }
}));

vi.mock('@/hooks/use-partner-types', async (importActual) => {
    const actual = await importActual<typeof import('@/hooks/use-partner-types')>();
    return {
        ...actual,
        usePartnerTypeOptions: ({ currentTypeId }: { currentTypeId?: string | null } = {}) => ({
            options: actual.toPartnerTypeOptions({
                rows: CATALOG as unknown as Parameters<
                    typeof actual.toPartnerTypeOptions
                >[0]['rows'],
                currentTypeId
            }),
            isLoading: false,
            isError: false
        })
    };
});

/**
 * A partner exactly as production holds one.
 *
 * Copied from the shape of `partners` on prod.
 */
function prodPartner() {
    return {
        name: 'Fundación Entre Ríos Sustentable',
        slug: 'fundacion-entre-rios-sustentable',
        typeId: NGO_TYPE_ID,
        logoUrl: 'https://images.pexels.com/photos/1108572/pexels-photo-1108572.jpeg',
        websiteUrl: 'https://www.entreriossustentable.org.ar',
        description: 'Una fundación de prueba.',
        lifecycleState: 'ACTIVE'
    } as unknown as PartnerFormProps['initialData'];
}

function renderForm(overrides: Partial<PartnerFormProps> = {}) {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
        <PartnerForm
            initialData={prodPartner()}
            submitLabel="Guardar cambios"
            onSubmit={onSubmit}
            {...overrides}
        />
    );
    return { onSubmit };
}

/** The submit button, addressed by role so a copy change does not break this. */
function submitButton() {
    return screen.getByRole('button', { name: /Guardar cambios/ });
}

describe('PartnerForm — the save actually leaves (H-161)', () => {
    it('submits a production partner', async () => {
        const { onSubmit } = renderForm();

        fireEvent.click(submitButton());

        // The assertion is the CALL, not the absence of an error message: the
        // bug rendered no error message either.
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
            slug: 'fundacion-entre-rios-sustentable'
        });
    });
});

describe('PartnerForm — a refused save says so (H-161)', () => {
    it('shows an error instead of doing nothing when a required field is empty', async () => {
        // The name IS genuinely required, by the schema and by the validator
        // alike. What must never happen again is the click landing on silence.
        const { onSubmit } = renderForm({
            initialData: { ...prodPartner(), name: '' } as PartnerFormProps['initialData']
        });

        fireEvent.click(submitButton());

        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
        expect(onSubmit).not.toHaveBeenCalled();
    });
});

describe('PartnerForm — direct creation claim email', () => {
    it('requires a claim email and submits the entered address when enabled', async () => {
        const { onSubmit } = renderForm({ withClaimEmail: true });
        fireEvent.click(submitButton());
        // The field shows it and the notice lists it.
        await waitFor(() =>
            expect(
                screen.getByLabelText(/Correo para el aviso de reclamo/)
            ).toHaveAccessibleDescription(/El correo para el aviso de reclamo es requerido/)
        );
        expect(onSubmit).not.toHaveBeenCalled();

        fireEvent.change(screen.getByLabelText(/Correo para el aviso de reclamo/), {
            target: { value: 'partner@example.test' }
        });
        fireEvent.click(submitButton());
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({
            ...prodPartner(),
            claimEmail: 'partner@example.test'
        });
    });

    it('keeps the claim email control out of forms without the prop', () => {
        renderForm();
        expect(screen.getByLabelText(/^Nombre/)).toBeInTheDocument();
        expect(screen.queryByLabelText('Correo para el aviso de reclamo')).not.toBeInTheDocument();
    });
});

describe('PartnerForm — a rejected save says so (HOS-1061)', () => {
    /**
     * Before this fix, a `PUT` that answered 409 (a slug already used by
     * another partner) left `await onSubmit(result.data)` uncaught: the
     * rejection vanished, nothing rendered, and the operator was left
     * believing the save had succeeded while their edit never persisted.
     */
    it('shows role="alert" and marks the slug field when the save rejects with a 409 slug conflict', async () => {
        const serverMessage = 'A partner with this slug already exists';
        const conflictMessage = 'admin-pages.partnerForm.conflict';
        const onSubmit = vi
            .fn()
            .mockRejectedValue(new ApiError(serverMessage, { status: 409, code: 'CONFLICT' }));

        render(
            <PartnerForm
                initialData={prodPartner()}
                submitLabel="Guardar cambios"
                onSubmit={onSubmit}
            />
        );

        fireEvent.click(submitButton());

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

        // The form-wide alert AND the slug field's own error both say it —
        // an operator scanning only the field, or only the top of the form,
        // must see it either way.
        await waitFor(() => {
            const alert = screen.getByRole('alert');
            expect(alert).toHaveTextContent(conflictMessage);
        });
        const matches = await screen.findAllByText(conflictMessage);
        expect(matches.length).toBeGreaterThanOrEqual(2);
        expect(screen.queryByText(serverMessage)).not.toBeInTheDocument();

        // The operator's slug input keeps their (duplicate) value on
        // screen — it must NOT look like a successful save discarded it.
        expect(screen.getByLabelText(/^Slug/)).toHaveValue(prodPartner()?.slug);
    });

    it('clears the slug field conflict as soon as the operator edits the slug again', async () => {
        const serverMessage = 'A partner with this slug already exists';
        const conflictMessage = 'admin-pages.partnerForm.conflict';
        const onSubmit = vi
            .fn()
            .mockRejectedValue(new ApiError(serverMessage, { status: 409, code: 'CONFLICT' }));

        render(
            <PartnerForm
                initialData={prodPartner()}
                submitLabel="Guardar cambios"
                onSubmit={onSubmit}
            />
        );

        fireEvent.click(submitButton());
        await waitFor(() => expect(screen.getAllByText(conflictMessage).length).toBeGreaterThan(0));

        fireEvent.change(screen.getByLabelText(/^Slug/), {
            target: { value: 'fundacion-entre-rios-sustentable-2' }
        });

        // The form-wide alert may persist until the next submit attempt, but
        // the slug field's own conflict marker must clear immediately —
        // otherwise it keeps blaming a value the operator already changed.
        await waitFor(() => expect(screen.getAllByText(conflictMessage).length).toBe(1));
    });

    it('still shows the generic global error for a non-409 failure (unchanged behavior)', async () => {
        const onSubmit = vi.fn().mockRejectedValue(new Error('Network error'));

        render(
            <PartnerForm
                initialData={prodPartner()}
                submitLabel="Guardar cambios"
                onSubmit={onSubmit}
            />
        );

        fireEvent.click(submitButton());

        await waitFor(() => {
            expect(screen.getByRole('alert')).toHaveTextContent(
                'No pudimos guardar los cambios. Intentá de nuevo.'
            );
        });
    });
});

describe('PartnerForm — catalog type select (HOS-2336 AC-4.1)', () => {
    it('lists only ACTIVE types for a partner whose type is active, and submits typeId', async () => {
        const { onSubmit } = renderForm();
        const select = screen.getByTestId('partner-type-select') as HTMLSelectElement;

        expect(within(select).queryByText(/Antiguo/)).toBeNull();
        fireEvent.change(select, { target: { value: MEDIA_TYPE_ID } });
        fireEvent.click(submitButton());

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ typeId: MEDIA_TYPE_ID });
        expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('type');
    });

    it('keeps the current inactive type selectable, marked "inactiva", so other edits save', async () => {
        const initialData = {
            ...prodPartner(),
            typeId: LEGACY_TYPE_ID
        } as PartnerFormProps['initialData'];
        const { onSubmit } = renderForm({ initialData });
        const select = screen.getByTestId('partner-type-select') as HTMLSelectElement;

        expect(select.value).toBe(LEGACY_TYPE_ID);
        expect(within(select).getByText('Antiguo (inactiva)')).toBeTruthy();
        fireEvent.click(submitButton());

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({ typeId: LEGACY_TYPE_ID });
    });
});

describe('PartnerForm — unsaved changes (HOS-3930)', () => {
    it('tells the guard about an edit, and forgets it once undone', () => {
        renderForm();
        const name = screen.getByDisplayValue('Fundación Entre Ríos Sustentable');
        expect(guard.isDirty?.()).toBe(false);

        fireEvent.change(name, { target: { value: 'Otra fundación' } });
        expect(guard.isDirty?.()).toBe(true);

        fireEvent.change(name, { target: { value: 'Fundación Entre Ríos Sustentable' } });
        expect(guard.isDirty?.()).toBe(false);
    });
});

describe('PartnerForm — field errors are read as text (HOS-4278)', () => {
    it('shows the message of a Zod issue next to a plain text one', () => {
        renderForm();

        setFieldErrors({
            field: 'name',
            onChange: { message: 'El nombre es muy corto' },
            onBlur: 'Falta el nombre'
        });

        expect(screen.getByText('El nombre es muy corto, Falta el nombre')).toBeInTheDocument();
        expect(document.body).not.toHaveTextContent('[object Object]');
    });
});
