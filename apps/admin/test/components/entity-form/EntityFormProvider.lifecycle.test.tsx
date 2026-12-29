/**
 * HOS-4273: saves, discards and resets the real entity form (AC-F4-1.1, AC-F4-1.2).
 *
 * The safety net of the TanStack Form upgrade: written against 0.42 and meant to pass
 * unchanged on 1.x. Nothing of the form is mocked, and every case checks the DOM inputs
 * besides the context, because a store that changes without reaching the screen is the
 * failure this has to catch.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as React from 'react';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
    EntityFormContext,
    type EntityFormContextValue
} from '@/components/entity-form/context/EntityFormContext';
import { EntityFormSection } from '@/components/entity-form/EntityFormSection';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityFormProvider } from '@/components/entity-form/providers/EntityFormProvider';
import type { EntityConfig } from '@/components/entity-form/types/entity-config.types';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

const basics: SectionConfig = {
    id: 'basics',
    title: 'Basics',
    layout: LayoutTypeEnum.GRID,
    fields: [
        { id: 'name', type: FieldTypeEnum.TEXT, label: 'Name' },
        {
            id: 'kind',
            type: FieldTypeEnum.SELECT,
            label: 'Kind',
            typeConfig: {
                options: [
                    { value: 'cabin', label: 'Cabin' },
                    { value: 'house', label: 'House' }
                ]
            }
        }
    ]
};
const capacity: SectionConfig = {
    id: 'capacity',
    title: 'Capacity',
    layout: LayoutTypeEnum.GRID,
    fields: [{ id: 'guests', type: FieldTypeEnum.NUMBER, label: 'Guests' }]
};
const config: EntityConfig = {
    id: 'lodging',
    entityType: 'lodging',
    sections: [basics, capacity],
    viewSections: [],
    editSections: [basics, capacity],
    routes: {
        base: '/lodging',
        view: '/lodging/$id',
        edit: '/lodging/$id/edit',
        sections: {},
        editSections: {}
    },
    permissions: { view: [], edit: [], create: [], delete: [] }
};
const zodSchema = z.object({
    name: z.string().min(3, 'Name too short'),
    kind: z.enum(['cabin', 'house']),
    guests: z.coerce.number().int().min(1, 'Guests too low')
});
const INITIAL = { name: 'River cabin', kind: 'cabin', guests: 4 } as const;

function mountForm() {
    const onSave = vi.fn(async (_values: Record<string, unknown>) => undefined);
    const onDiscard = vi.fn();
    const current: { form: EntityFormContextValue | null } = { form: null };
    const saveRejected = vi.fn();

    function Harness() {
        const form = React.useContext(EntityFormContext) as EntityFormContextValue;
        current.form = form;
        return (
            <>
                {[basics, capacity].map((section) => (
                    <EntityFormSection
                        key={section.id}
                        config={section}
                        values={form.values}
                        errors={form.errors}
                        onFieldChange={form.setFieldValue}
                        onFieldBlur={() => undefined}
                        userPermissions={[]}
                    />
                ))}
                <button
                    type="button"
                    onClick={() => void form.save().catch(saveRejected)}
                >
                    Save
                </button>
                <button
                    type="button"
                    onClick={form.discard}
                >
                    Discard
                </button>
                <button
                    type="button"
                    onClick={form.reset}
                >
                    Reset
                </button>
            </>
        );
    }

    renderWithProviders(
        <EntityFormProvider
            config={config}
            initialValues={INITIAL}
            userPermissions={[]}
            zodSchema={zodSchema}
            onSave={onSave}
            onDiscard={onDiscard}
        >
            <Harness />
        </EntityFormProvider>
    );
    const context = () => {
        if (!current.form) throw new Error('The form did not mount');
        return current.form;
    };
    return { user: userEvent.setup({ delay: null }), onSave, onDiscard, saveRejected, context };
}

const nameInput = () => screen.getByLabelText('Name');
const guestsInput = () => screen.getByLabelText('Guests');
const kindSelect = () => screen.getByRole('combobox', { name: 'Kind' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

async function editEveryField(user: ReturnType<typeof userEvent.setup>) {
    await user.clear(nameInput());
    await user.type(nameInput(), 'Lake house');
    kindSelect().focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('option', { name: 'House' }));
    await user.clear(guestsInput());
    await user.type(guestsInput(), '6');
}

function expectOnScreen({
    name,
    kind,
    guests
}: {
    readonly name: string;
    readonly kind: string;
    readonly guests: number;
}) {
    expect(nameInput()).toHaveValue(name);
    expect(kindSelect()).toHaveTextContent(kind);
    expect(guestsInput()).toHaveValue(guests);
}

function expectClean(context: () => EntityFormContextValue) {
    expect(context().dirtyFields).toEqual({});
    expect(context().errors).toEqual({});
    expect(context().hasUnsavedChanges()).toBe(false);
}

it('saves the edited values, keeps them on screen and leaves the form clean', async () => {
    const { user, onSave, context } = mountForm();
    expectOnScreen({ name: 'River cabin', kind: 'Cabin', guests: 4 });

    await editEveryField(user);
    expect(Object.keys(context().dirtyFields).sort()).toEqual(['guests', 'kind', 'name']);
    press('Save');

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const saved = onSave.mock.calls[0]?.[0];
    expect(saved).toMatchObject({ name: 'Lake house', kind: 'house' });
    expect(Number(saved?.guests)).toBe(6);
    await waitFor(() => expectClean(context));
    expectOnScreen({ name: 'Lake house', kind: 'House', guests: 6 });
    expect(context().values).toMatchObject({ name: 'Lake house', kind: 'house' });
});

it.each(['Discard', 'Reset'])('%s puts the initial values back on screen', async (action) => {
    const { user, onSave, onDiscard, context } = mountForm();
    await editEveryField(user);
    expectOnScreen({ name: 'Lake house', kind: 'House', guests: 6 });

    press(action);

    await waitFor(() => expectOnScreen({ name: 'River cabin', kind: 'Cabin', guests: 4 }));
    expect(context().values).toEqual(INITIAL);
    expectClean(context);
    expect(onSave).not.toHaveBeenCalled();
    expect(onDiscard).toHaveBeenCalledTimes(action === 'Discard' ? 1 : 0);
});

it('does not save an invalid form, and keeps what was typed and its error', async () => {
    const { user, onSave, saveRejected, context } = mountForm();
    await user.clear(nameInput());
    await user.type(nameInput(), 'ab');

    press('Save');

    expect(await screen.findByText(/Name too short/)).toBeInTheDocument();
    await waitFor(() => expect(saveRejected).toHaveBeenCalledTimes(1));
    expect(onSave).not.toHaveBeenCalled();
    expect(context().errors).toEqual({ name: 'Name too short' });
    expect(context().dirtyFields).toEqual({ name: true });
    expectOnScreen({ name: 'ab', kind: 'Cabin', guests: 4 });
});

it.each(['Discard', 'Reset'])('%s after a refused save clears the error', async (action) => {
    const { user, context } = mountForm();
    await user.clear(nameInput());
    press('Save');
    expect(await screen.findByText(/Name too short/)).toBeInTheDocument();

    press(action);

    await waitFor(() => expect(nameInput()).toHaveValue('River cabin'));
    expect(screen.queryByText(/Name too short/)).not.toBeInTheDocument();
    expectClean(context);
});
