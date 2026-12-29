/**
 * EntityPageBase save path sends only what changed (HOS-1493).
 *
 * On somebody else's listing the API accepts content fields only (action 15),
 * so an unchanged status/visibility field riding along made every support edit
 * fail with 403. These tests drive the real EntityPageBase + EntityEditContent
 * and assert the payload handed to the update mutation.
 */
import { ContactInfoSchema, SocialNetworkSchema } from '@repo/schemas';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const addToast = vi.fn();

vi.mock('@/components/shared/UnsavedChangesGuard', () => ({ UnsavedChangesGuard: () => null }));

vi.mock('@repo/i18n', () => ({
    useTranslations: () => ({ t: (key: string) => key, tPlural: (key: string) => key })
}));

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key, tPlural: (key: string) => key })
}));

vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast })
}));

vi.mock('@/env', () => ({
    env: { VITE_DEBUG_LAZY_SECTIONS: false }
}));

import type { EntityFormContextValue } from '@/components/entity-form/context/EntityFormContext';
import { EntityFormContext } from '@/components/entity-form/context/EntityFormContext';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { ENTITY_EDIT_FORM_ID } from '@/components/entity-header/EntityPageHeader';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { EntityPageBase } from '@/components/entity-pages/EntityPageBase';
import { ApiError } from '@/lib/errors';

// ---------------------------------------------------------------------------
// Fixtures — one section mixing content fields (name, description, the
// nested location group) with non-content ones (visibility, lifecycleState),
// like the real listing edit sections.
// ---------------------------------------------------------------------------

/** Writes into the live form exactly like an input would. */
function Editor() {
    const ctx = React.useContext(EntityFormContext) as EntityFormContextValue;
    return (
        <>
            <button
                type="button"
                data-testid="edit-description"
                onClick={() => ctx.setFieldValue('description', 'New description')}
            >
                description
            </button>
            <button
                type="button"
                data-testid="retype-location-same"
                onClick={() => {
                    ctx.setFieldValue('location.city', 'Colón');
                    ctx.setFieldValue('contactInfo', {
                        phones: ['+54 3447 000000'],
                        website: 'https://casa.test'
                    });
                }}
            >
                location same
            </button>
            <button
                type="button"
                data-testid="clear-successor"
                onClick={() => ctx.setFieldValue('succeededByEventId', undefined)}
            >
                clear successor
            </button>
            <button
                type="button"
                data-testid="edit-location-city"
                onClick={() => ctx.setFieldValue('location.city', 'Paraná')}
            >
                location city
            </button>
        </>
    );
}

const field = (id: string) => ({ id, type: FieldTypeEnum.TEXT, label: id });

const mixedSection: SectionConfig = {
    id: 'basic-info',
    title: 'Basic',
    layout: LayoutTypeEnum.GRID,
    fields: [
        field('name'),
        field('description'),
        field('visibility'),
        field('lifecycleState'),
        field('location.city'),
        field('location.state'),
        field('contactInfo'),
        { ...field('succeededByEventId'), sendNullWhenCleared: true }
    ],
    customRender: () => <Editor />
};

const entity = {
    id: 'acc-1',
    name: 'Casa del Río',
    description: 'Old description',
    visibility: 'PUBLIC',
    lifecycleState: 'ACTIVE',
    location: { city: 'Colón', state: 'Entre Ríos' },
    contactInfo: { phones: ['+54 3447 000000'], website: 'https://casa.test' },
    succeededByEventId: '00000000-0000-4000-8000-000000002028'
};

function renderPage(
    mutateAsync: (values: Record<string, unknown>) => Promise<unknown>,
    options: {
        readonly section?: SectionConfig;
        readonly zodSchema?: z.ZodType;
        readonly entity?: Record<string, unknown>;
    } = {}
) {
    const entityData = {
        mode: 'edit' as const,
        setMode: vi.fn(),
        switchToView: vi.fn(),
        switchToEdit: vi.fn(),
        entity: options.entity ?? entity,
        isLoading: false,
        error: null,
        entityConfig: { viewSections: [], editSections: [options.section ?? mixedSection] },
        userPermissions: [],
        canView: true,
        canEdit: true,
        goToList: vi.fn(),
        goToView: vi.fn(),
        goToEdit: vi.fn(),
        updateMutation: { mutateAsync, isLoading: false }
    };
    render(
        <EntityPageBase
            entityType="accommodation"
            entityId="acc-1"
            initialMode="edit"
            entityData={entityData}
            zodSchema={options.zodSchema}
        >
            <EntityEditContent entityType="accommodation" />
        </EntityPageBase>
    );
    return entityData;
}

const submit = async () => {
    const form = document.getElementById(ENTITY_EDIT_FORM_ID) as HTMLFormElement;
    await act(async () => {
        fireEvent.submit(form);
    });
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('EntityPageBase save sends only the changed fields (HOS-1493)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('sends only the edited content field, never the unchanged non-content ones', async () => {
        // Arrange
        const mutateAsync = vi.fn().mockResolvedValue({});
        renderPage(mutateAsync);

        // Act
        act(() => {
            fireEvent.click(screen.getByTestId('edit-description'));
        });
        await submit();

        // Assert
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
        expect(mutateAsync.mock.calls[0]?.[0]).toStrictEqual({
            description: 'New description'
        });
    });

    it('does not call the mutation when nothing changed and says there is nothing to save', async () => {
        // Arrange
        const mutateAsync = vi.fn().mockResolvedValue({});
        const entityData = renderPage(mutateAsync);

        // Act
        await submit();

        // Assert
        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith(
                expect.objectContaining({ message: 'error.form.no-changes', variant: 'info' })
            )
        );
        expect(mutateAsync).not.toHaveBeenCalled();
        expect(entityData.goToView).not.toHaveBeenCalled();
    });

    it('leaves out a nested object whose value did not change, even when re-written', async () => {
        // Arrange
        const mutateAsync = vi.fn().mockResolvedValue({});
        renderPage(mutateAsync);

        // Act — the location and the contact object are re-written with the same
        // values (the object as a NEW reference).
        act(() => {
            fireEvent.click(screen.getByTestId('retype-location-same'));
            fireEvent.click(screen.getByTestId('edit-description'));
        });
        await submit();

        // Assert
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
        expect(mutateAsync.mock.calls[0]?.[0]).toStrictEqual({
            description: 'New description'
        });
    });

    it('sends the whole nested group when one of its fields changed', async () => {
        // Arrange
        const mutateAsync = vi.fn().mockResolvedValue({});
        renderPage(mutateAsync);

        // Act
        act(() => {
            fireEvent.click(screen.getByTestId('edit-location-city'));
        });
        await submit();

        // Assert — the server receives a complete location, not a fragment.
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
        expect(mutateAsync.mock.calls[0]?.[0]).toStrictEqual({
            location: { city: 'Paraná', state: 'Entre Ríos' }
        });
    });

    it('shows the specific forbidden message on a 403, not the API message', async () => {
        // Arrange
        const mutateAsync = vi.fn().mockRejectedValue(
            new ApiError('Action 15 edits content only; not allowed: visibility', {
                status: 403,
                code: 'FORBIDDEN'
            })
        );
        const entityData = renderPage(mutateAsync);

        // Act
        act(() => {
            fireEvent.click(screen.getByTestId('edit-description'));
        });
        await submit();

        // Assert
        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({
                title: 'error.form.save-failed',
                message: 'error.form.save-forbidden',
                variant: 'error'
            })
        );
        expect(entityData.goToView).not.toHaveBeenCalled();
    });
});

describe('EntityPageBase save sends null for an opted-in cleared field (HOS-3086)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('sends succeededByEventId: null when the linked successor is cleared', async () => {
        // Arrange
        const mutateAsync = vi.fn().mockResolvedValue({});
        renderPage(mutateAsync);

        // Act
        act(() => {
            fireEvent.click(screen.getByTestId('clear-successor'));
        });
        await submit();

        // Assert
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
        expect(mutateAsync.mock.calls[0]?.[0]).toStrictEqual({ succeededByEventId: null });
    });
});

describe('EntityPageBase save clears a contact value (HOS-3874)', () => {
    /** Types through the live form, the way an input does. */
    function ClearButton({ fieldId }: { readonly fieldId: string }) {
        const ctx = React.useContext(EntityFormContext) as EntityFormContextValue;
        return (
            <button
                type="button"
                onClick={() => ctx.setFieldValue(fieldId, '')}
            >
                {`clear ${fieldId}`}
            </button>
        );
    }

    const clearable = ['contactInfo.mobilePhone', 'socialNetworks.facebook', 'profile.website'];
    const contactSection: SectionConfig = {
        id: 'contact',
        title: 'Contact',
        layout: LayoutTypeEnum.GRID,
        fields: [
            field('contactInfo.mobilePhone'),
            field('contactInfo.website'),
            field('socialNetworks.facebook'),
            { ...field('profile.website'), sendNullWhenCleared: true },
            field('profile.bio')
        ],
        customRender: () => (
            <>
                {clearable.map((id) => (
                    <ClearButton
                        key={id}
                        fieldId={id}
                    />
                ))}
            </>
        )
    };
    const schema = z.object({
        contactInfo: ContactInfoSchema.nullish(),
        socialNetworks: SocialNetworkSchema.nullish(),
        profile: z.object({ website: z.string().url().nullish(), bio: z.string() }).partial()
    });

    it.each([
        [
            'contactInfo.mobilePhone',
            { contactInfo: { mobilePhone: null, website: 'https://casa.test' } }
        ],
        ['socialNetworks.facebook', { socialNetworks: { facebook: null } }],
        ['profile.website', { profile: { website: null, bio: 'Hola' } }]
    ])('validates and sends null for %s', async (fieldId, expected) => {
        // Arrange
        const mutateAsync = vi.fn().mockResolvedValue({});
        renderPage(mutateAsync, {
            section: contactSection,
            zodSchema: schema,
            entity: {
                id: 'acc-1',
                contactInfo: { mobilePhone: '+54 9 3442 123456', website: 'https://casa.test' },
                socialNetworks: { facebook: 'https://facebook.com/casa' },
                profile: { website: 'https://ana.test', bio: 'Hola' }
            }
        });

        // Act
        act(() => {
            fireEvent.click(screen.getByText(`clear ${fieldId}`));
        });
        await submit();

        // Assert
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
        expect(mutateAsync.mock.calls[0]?.[0]).toStrictEqual(expected);
    });
});

describe('EntityPageBase save omits unchanged amenityIds (HOS-3884)', () => {
    /**
     * The venue/experience save REPLACES the amenity set with whatever the
     * payload carries. If the form sent `amenityIds` on every save, renaming
     * the listing would wipe its amenities whenever the card failed to load
     * them (HOS-3884). The payload must therefore carry the ids only when the
     * user actually touched the field.
     */
    function NameEditor() {
        const ctx = React.useContext(EntityFormContext) as EntityFormContextValue;
        return (
            <button
                type="button"
                data-testid="edit-name"
                onClick={() => ctx.setFieldValue('name', 'Nuevo nombre')}
            >
                name
            </button>
        );
    }

    const FIVE_IDS = [
        '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000003',
        '00000000-0000-4000-8000-000000000004',
        '00000000-0000-4000-8000-000000000005'
    ];

    const amenitySection: SectionConfig = {
        id: 'listing-operational',
        title: 'Operational',
        layout: LayoutTypeEnum.GRID,
        fields: [
            field('name'),
            {
                id: 'amenityIds',
                type: FieldTypeEnum.AMENITY_SELECT,
                label: 'Amenities'
            }
        ],
        customRender: () => <NameEditor />
    };

    it('saving another field does not send amenityIds', async () => {
        // Arrange — the card preloaded five amenities (F1.11 read-back).
        const mutateAsync = vi.fn().mockResolvedValue({});
        renderPage(mutateAsync, {
            section: amenitySection,
            entity: {
                id: 'venue-1',
                name: 'La Casa',
                amenityIds: FIVE_IDS
            }
        });

        // Act — change only the name and save.
        act(() => {
            fireEvent.click(screen.getByTestId('edit-name'));
        });
        await submit();

        // Assert — the amenity set is NOT part of the payload.
        await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
        expect(mutateAsync.mock.calls[0]?.[0]).toStrictEqual({ name: 'Nuevo nombre' });
    });

    it('the edit screen locks the amenities when the response has no ids', () => {
        const { customRender: _customRender, ...rendered } = amenitySection;
        const section = {
            ...rendered,
            fields: [
                field('name'),
                {
                    id: 'amenityIds',
                    type: FieldTypeEnum.AMENITY_SELECT,
                    label: 'Amenities',
                    typeConfig: {
                        multiple: true,
                        searchMode: 'client',
                        applicableVertical: 'venue'
                    }
                }
            ]
        } as SectionConfig;

        renderPage(vi.fn(), { section, entity: { id: 'venue-1', name: 'La Casa' } });

        expect(screen.getByRole('combobox', { name: /Amenities/ })).toBeDisabled();
        expect(
            screen.getByText('admin-common.entityForm.catalogIdsUnavailable')
        ).toBeInTheDocument();
    });
});
