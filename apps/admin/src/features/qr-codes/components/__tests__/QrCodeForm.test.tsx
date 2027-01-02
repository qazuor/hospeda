/**
 * `QrCodeForm` — what the panel actually sends (HOS-981 PR 3).
 *
 * THE PROPERTY UNDER TEST IS THE SUBMITTED PAYLOAD, never the markup. The
 * failure this file guards against is invisible on screen: the form looks
 * correct, the save succeeds, and a drawing setting the operator never touched
 * is gone from the stored code. So every assertion is on the object handed to
 * `onSubmit`, compared with `toStrictEqual` — `objectContaining` is blind to a
 * key being present that should not be, and here the extra keys are the damage.
 *
 * The fixture is a code stored RED for that reason: black is the value a broken
 * patch would destroy it into, so a fixture left at the default could not tell
 * the two apart.
 *
 * Labels are queried with regular expressions rather than exact strings. Under
 * the suite's i18n mock a label renders as its key, and `getByLabelText` does
 * not honour `aria-hidden` — an exact-string query is one decoration away from
 * breaking for reasons that have nothing to do with the form.
 */

import type { QrCode } from '@repo/schemas';
import {
    QrCodeCenterLogoEnum,
    QrCodeErrorCorrectionLevelEnum,
    QrCodeFormatEnum,
    QrCodeSourceEnum
} from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { expectNoUnhandledRejection } from '../../../../../test/helpers/unhandled-rejection';
import { QrCodeForm } from '../QrCodeForm';
import { diffRenderOptions } from '../qr-code-form.payload';

const guard = vi.hoisted(() => ({ isDirty: undefined as undefined | (() => boolean) }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        guard.isDirty = isDirty;
        return null;
    }
}));

const RED = '#ff0000';

/** A code stored red, exactly as the API would hand one back. */
function redQrCode(): QrCode {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'Live2345',
        targetUrl: 'https://hospeda.com.ar/es/destinos/colon/',
        label: 'Cartelera plaza Ramírez',
        description: null,
        source: QrCodeSourceEnum.MANUAL,
        entityType: null,
        entityId: null,
        renderOptions: {
            errorCorrectionLevel: QrCodeErrorCorrectionLevelEnum.M,
            format: QrCodeFormatEnum.SVG,
            margin: 4,
            size: null,
            foregroundColor: RED,
            backgroundColor: '#ffffff',
            centerLogo: QrCodeCenterLogoEnum.NONE
        },
        isActive: true,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        deletedAt: null,
        createdById: null,
        updatedById: null,
        deletedById: null
    } as QrCode;
}

function renderEditForm() {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();
    render(
        <QrCodeForm
            mode="edit"
            initialData={redQrCode()}
            onSubmit={onSubmit}
            onCancel={onCancel}
        />
    );
    return { onSubmit, onCancel };
}

function submit() {
    fireEvent.click(screen.getByRole('button', { name: /actions\.save/i }));
}

describe('QrCodeForm — edit mode', () => {
    it('keeps the changed destination and can retry a rejected save', async () => {
        const { onSubmit } = renderEditForm();
        onSubmit.mockRejectedValueOnce(new Error('Raw API error'));
        const url = screen.getByLabelText(/targetUrlLabel/i);
        const value = 'https://hospeda.com.ar/es/alojamientos/hotel-plaza/';
        fireEvent.change(url, { target: { value } });
        await expectNoUnhandledRejection(async () => {
            submit();
            await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
        });
        expect(url).toHaveValue(value);
        expect(screen.getByRole('button', { name: /actions\.save/i })).toBeEnabled();
        submit();
        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    });
    /**
     * The retarget: the one edit the whole entity exists for. Asserting the
     * payload rather than the input's value is what makes this a claim about a
     * request leaving, not about React holding state.
     */
    it('submits the new destination', async () => {
        const { onSubmit } = renderEditForm();

        fireEvent.change(screen.getByLabelText(/targetUrlLabel/i), {
            target: { value: 'https://hospeda.com.ar/es/alojamientos/hotel-plaza/' }
        });
        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({
            targetUrl: 'https://hospeda.com.ar/es/alojamientos/hotel-plaza/'
        });
    });

    /**
     * THE COLOUR-SURVIVAL PROBE, panel side.
     *
     * Changing the margin must send the margin and nothing else. Sending the
     * whole render object would still "work" against a merging API, but it would
     * overwrite whatever a concurrent edit had changed, and it would make the
     * form's own "only what you touch is saved" copy untrue.
     */
    it('a margin change submits the margin alone — the red is not in the payload', async () => {
        const { onSubmit } = renderEditForm();

        fireEvent.change(screen.getByLabelText(/marginLabel/i), { target: { value: '8' } });
        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        const payload = onSubmit.mock.calls[0]?.[0] as { renderOptions: Record<string, unknown> };

        expect(payload).toStrictEqual({ renderOptions: { margin: 8 } });
        expect(payload.renderOptions).not.toHaveProperty('foregroundColor');
    });

    /**
     * HOS-1298: retiring a printed code is "deactivate", not "delete". The flag
     * must leave the form as `isActive: false`, alone.
     */
    it('turning Active off submits isActive false', async () => {
        const { onSubmit } = renderEditForm();

        fireEvent.click(screen.getByRole('switch'));
        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({ isActive: false });
    });

    it('turning Active off and renaming in one save submits both fields', async () => {
        const { onSubmit } = renderEditForm();

        fireEvent.change(screen.getByLabelText(/labelLabel/i), { target: { value: 'X' } });
        fireEvent.click(screen.getByRole('switch'));
        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({ label: 'X', isActive: false });
    });

    /**
     * The slug is already printed on a sticker, and the API refuses a body that
     * carries one. Renaming the label must not smuggle it in.
     */
    it('never submits a slug', async () => {
        const { onSubmit } = renderEditForm();

        fireEvent.change(screen.getByLabelText(/labelLabel/i), {
            target: { value: 'Cartelera peatonal' }
        });
        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('slug');
    });

    /** The slug is shown, but as text — there is no field to type into. */
    it('renders the slug read-only, with no editable control for it', () => {
        renderEditForm();

        expect(screen.getByText('Live2345')).toBeInTheDocument();
        expect(screen.queryByLabelText(/slugLabel/i)).toBeNull();
    });

    /**
     * An untouched form submits an empty patch rather than re-writing every
     * field with the value it already had. Also the non-vacuity guard for the
     * tests above: if the form submitted everything unconditionally, they would
     * all pass on a payload that happened to contain the right key.
     */
    it('submits nothing when nothing changed', async () => {
        const { onSubmit } = renderEditForm();

        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(onSubmit.mock.calls[0]?.[0]).toStrictEqual({});
    });

    /**
     * The save button must actually reach `onSubmit`. Reading form state during
     * render freezes it, leaving a button that never enables and a save that
     * neither happens nor complains — with typecheck perfectly happy. Every
     * assertion above depends on this one being true.
     */
    it('reaches onSubmit at all', async () => {
        const { onSubmit } = renderEditForm();

        expect(screen.getByRole('button', { name: /actions\.save/i })).not.toBeDisabled();
        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    });
});

describe('diffRenderOptions', () => {
    const original = {
        format: QrCodeFormatEnum.SVG,
        errorCorrectionLevel: QrCodeErrorCorrectionLevelEnum.M,
        margin: 4,
        size: '',
        foregroundColor: RED,
        backgroundColor: '#ffffff',
        centerLogo: QrCodeCenterLogoEnum.NONE
    };

    it('returns undefined when nothing moved', () => {
        expect(diffRenderOptions({ ...original }, original)).toBeUndefined();
    });

    it('reports only the field that moved', () => {
        expect(diffRenderOptions({ ...original, margin: 8 }, original)).toStrictEqual({
            margin: 8
        });
    });

    /**
     * Compares against the LOADED row, not against the schema defaults. A code
     * stored red must not be reported as "changed to black" merely because black
     * is what the schema would have defaulted to.
     */
    it('does not report a stored non-default value as a change', () => {
        expect(diffRenderOptions({ ...original, margin: 8 }, original)).not.toHaveProperty(
            'foregroundColor'
        );
    });

    /** An emptied size means "unconstrained", which is `null` and not `0`. */
    it('maps an emptied size to null', () => {
        expect(
            diffRenderOptions({ ...original, size: '' }, { ...original, size: '512' })
        ).toStrictEqual({ size: null });
    });

    it('reports a real colour change', () => {
        expect(
            diffRenderOptions({ ...original, foregroundColor: '#0000ff' }, original)
        ).toStrictEqual({ foregroundColor: '#0000ff' });
    });

    /**
     * The centre logo and the correction level travel TOGETHER (HOS-981 PR 5).
     *
     * The one deliberate exception to "send only what moved", and it is not a
     * convenience: `QrCodeRenderOptionsPatchSchema` refuses a lone
     * `{centerLogo: 'HOSPEDA'}` and a lone level reduction, because the server
     * sees only the payload and a mark's affordability depends on both. A panel
     * that sent one of them would be refused with a validation error the
     * operator cannot act on — they changed exactly one control.
     */
    it('sends the correction level alongside a centre-logo change', () => {
        expect(
            diffRenderOptions({ ...original, centerLogo: QrCodeCenterLogoEnum.HOSPEDA }, original)
        ).toStrictEqual({
            centerLogo: QrCodeCenterLogoEnum.HOSPEDA,
            errorCorrectionLevel: QrCodeErrorCorrectionLevelEnum.M
        });
    });

    it('sends the centre logo alongside a correction-level change', () => {
        expect(
            diffRenderOptions(
                { ...original, errorCorrectionLevel: QrCodeErrorCorrectionLevelEnum.H },
                original
            )
        ).toStrictEqual({
            centerLogo: QrCodeCenterLogoEnum.NONE,
            errorCorrectionLevel: QrCodeErrorCorrectionLevelEnum.H
        });
    });

    /**
     * The pairing is scoped to the pair. Without this, "send both when either
     * moves" could have been implemented as "send everything", which would
     * reintroduce the very defect `diffRenderOptions` exists to prevent —
     * repainting a stored red code black on an unrelated edit.
     */
    it('does not drag the pair into an unrelated edit', () => {
        const patch = diffRenderOptions({ ...original, margin: 8 }, original);

        expect(patch).not.toHaveProperty('centerLogo');
        expect(patch).not.toHaveProperty('errorCorrectionLevel');
    });
});

/**
 * A refused submit has to SAY SO (HOS-981 PR 3, F3).
 *
 * The defect: the only validation was a `safeParse` inside `form.onSubmit`
 * whose failure path threw a raw i18n key into a `form.handleSubmit()` nobody
 * caught. Leaving the destination blank and pressing Save produced nothing at
 * all — no toast, no red field, no console line, no request. Every assertion
 * here therefore checks BOTH that `onSubmit` was not reached AND that the
 * operator was told; either one alone would pass against a form that silently
 * refuses or one that silently accepts.
 */
describe('QrCodeForm — a refused submit says so', () => {
    function renderCreateForm() {
        const onSubmit = vi.fn().mockResolvedValue(undefined);
        render(
            <QrCodeForm
                mode="create"
                onSubmit={onSubmit}
                onCancel={vi.fn()}
            />
        );
        return { onSubmit };
    }

    it('an empty destination is refused, and reported', async () => {
        const { onSubmit } = renderCreateForm();

        fireEvent.change(screen.getByLabelText(/labelLabel/i), {
            target: { value: 'Cartelera plaza' }
        });
        // targetUrl deliberately left blank.
        submit();

        await waitFor(() =>
            expect(screen.getByTestId('qr-code-form-error')).toHaveTextContent(/targetUrlLabel/)
        );
        expect(screen.getByLabelText(/targetUrlLabel/i)).toHaveAttribute('aria-invalid', 'true');
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('an empty name is refused, and reported', async () => {
        const { onSubmit } = renderCreateForm();

        fireEvent.change(screen.getByLabelText(/targetUrlLabel/i), {
            target: { value: 'https://hospeda.com.ar/es/' }
        });
        submit();

        await waitFor(() =>
            expect(screen.getByTestId('qr-code-form-error')).toHaveTextContent(/labelLabel/)
        );
        expect(screen.getByLabelText(/labelLabel/i)).toHaveAttribute('aria-invalid', 'true');
        expect(onSubmit).not.toHaveBeenCalled();
    });

    /**
     * A malformed destination and an out-of-range size are stopped by the
     * BROWSER, before any of this code runs: the inputs are `type="url"` and
     * `type="number" min=64`, so the form is `:invalid` and no `submit` event is
     * ever fired. jsdom implements that faithfully, which is why these assert on
     * `checkValidity()` and on the absence of a request rather than on the
     * banner — a banner assertion here would be asserting something the operator
     * never sees, because they get the browser's own bubble instead.
     *
     * The property under test is the same one either way: a click never
     * silently does nothing.
     */
    it.each([
        ['a destination with no scheme', /targetUrlLabel/i, 'hospeda.com.ar'],
        ['a size below the printable floor', /sizeLabel/i, '10']
    ])('%s is stopped by native validation, not silently swallowed', async (_label, query, value) => {
        const { onSubmit } = renderCreateForm();

        fireEvent.change(screen.getByLabelText(/labelLabel/i), {
            target: { value: 'Cartelera plaza' }
        });
        fireEvent.change(screen.getByLabelText(/targetUrlLabel/i), {
            target: { value: 'https://hospeda.com.ar/es/' }
        });
        const field = screen.getByLabelText(query) as HTMLInputElement;
        fireEvent.change(field, { target: { value } });
        submit();

        expect(field.checkValidity()).toBe(false);
        await waitFor(() => expect(onSubmit).not.toHaveBeenCalled());
    });

    /**
     * The case the browser CANNOT catch, and therefore the one that proves the
     * banner path is wired: the slug is a plain text input with no pattern
     * attribute, so a value outside the QR alphabet sails past native validation
     * and is refused by the schema inside the submit handler.
     */
    it('a slug outside the QR alphabet is refused, reported, and marks the field', async () => {
        const { onSubmit } = renderCreateForm();

        fireEvent.change(screen.getByLabelText(/labelLabel/i), {
            target: { value: 'Cartelera plaza' }
        });
        fireEvent.change(screen.getByLabelText(/targetUrlLabel/i), {
            target: { value: 'https://hospeda.com.ar/es/' }
        });
        fireEvent.change(screen.getByLabelText(/slugLabel/i), { target: { value: 'no-0k-slug' } });
        submit();

        await waitFor(() =>
            expect(screen.getByTestId('qr-code-form-error')).toHaveTextContent(/slugLabel/)
        );
        expect(screen.getByLabelText(/slugLabel/i)).toHaveAttribute('aria-invalid', 'true');
        expect(onSubmit).not.toHaveBeenCalled();
    });

    /**
     * Non-vacuity: the same form with everything filled in DOES submit. Without
     * this, a form that refused every input would pass all four tests above.
     */
    it('a complete form still submits', async () => {
        const { onSubmit } = renderCreateForm();

        fireEvent.change(screen.getByLabelText(/labelLabel/i), {
            target: { value: 'Cartelera plaza' }
        });
        fireEvent.change(screen.getByLabelText(/targetUrlLabel/i), {
            target: { value: 'https://hospeda.com.ar/es/' }
        });
        submit();

        await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
        expect(screen.queryByTestId('qr-code-form-error')).toBeNull();
    });
});

describe('QrCodeForm — unsaved changes (HOS-3930)', () => {
    it('tells the guard about an edited field or tag, and forgets a field once undone', () => {
        const hasTagChanges = vi.fn(() => false);
        render(
            <QrCodeForm
                mode="edit"
                initialData={redQrCode()}
                onSubmit={vi.fn()}
                onCancel={vi.fn()}
                hasTagChanges={hasTagChanges}
            />
        );
        const label = screen.getByDisplayValue('Cartelera plaza Ramírez');
        expect(guard.isDirty?.()).toBe(false);

        fireEvent.change(label, { target: { value: 'Otra cartelera' } });
        expect(guard.isDirty?.()).toBe(true);

        fireEvent.change(label, { target: { value: 'Cartelera plaza Ramírez' } });
        expect(guard.isDirty?.()).toBe(false);

        hasTagChanges.mockReturnValue(true);
        expect(guard.isDirty?.()).toBe(true);
    });
});
