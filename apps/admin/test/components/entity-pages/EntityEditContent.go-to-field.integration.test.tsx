/**
 * @file EntityEditContent.go-to-field.integration.test.tsx
 * @description Real integration of the HOS-3900 "Ir a {campo}" flow on the
 * EDIT page — no fake handler: the real EntityFormProvider + EntityEditContent
 * + SectionAccordion + FormErrorSummary + the `openSection` event bus.
 *
 * Pins the AC-F1-5.5 chain end to end and the HOS-3904 revision findings:
 *
 * - After a failed save the focus lands on the error summary (H2 mutation:
 *   dropping `summaryRef` focus in EntityEditContent must turn this red).
 * - Clicking a summary entry of a COLLAPSED section re-opens it through the
 *   event bus and moves the focus into the field control (H2 mutations:
 *   dropping `openSection` or `focusFieldElement` must turn this red).
 * - The section's own scroll (scheduled by the accordion at the second frame)
 *   runs BEFORE the field takes focus, so a field at the end of a tall
 *   section ends up centered in view instead of scrolled away (H4).
 * - A rejected API save never echoes the technical message in the toast, and
 *   a thrown non-ApiError (browser `TypeError`) never leaks its message
 *   either (H5/H6 mutations: reverting `getFriendlyErrorInfo(error).description`
 *   to `error.message` in EntityEditContent must turn these red).
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { addToastMock } = vi.hoisted(() => ({ addToastMock: vi.fn() }));

// `@repo/i18n` is deliberately NOT mocked: the H5/H6 assertions below pin the
// REAL Spanish catalog texts the panel ships, and a stub `t` is exactly what
// let raw messages slip through suites before.

vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: addToastMock })
}));

vi.mock('@/features/billing/use-effective-set', () => ({
    useEffectiveSet: () => ({ has: () => true, isLoading: false })
}));

vi.mock('@/env', () => ({
    env: { VITE_DEBUG_LAZY_SECTIONS: false }
}));

import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityFormProvider } from '@/components/entity-form/providers/EntityFormProvider';
import type { EntityConfig } from '@/components/entity-form/types/entity-config.types';
import type { SectionConfig } from '@/components/entity-form/types/section-config.types';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { ApiError } from '@/lib/errors/api-error';

// ---------------------------------------------------------------------------
// Fixtures — `basic-info` renders open (index 0); `contact-info` starts
// collapsed (index !== 0) so its input is NOT mounted until something opens it.
// ---------------------------------------------------------------------------

const basicSection: SectionConfig = {
    id: 'basic-info',
    title: 'Basic',
    layout: LayoutTypeEnum.GRID,
    fields: [{ id: 'title', type: FieldTypeEnum.TEXT, label: 'Title', required: true }]
};

const contactSection: SectionConfig = {
    id: 'contact-info',
    title: 'Contact',
    layout: LayoutTypeEnum.GRID,
    fields: [{ id: 'phone', type: FieldTypeEnum.TEXT, label: 'Phone', required: true }]
};

const config: EntityConfig = {
    id: 'post',
    entityType: 'post',
    sections: [basicSection, contactSection],
    viewSections: [],
    editSections: [basicSection, contactSection],
    routes: {
        base: '/contenido/blog',
        view: '/contenido/blog/$id',
        edit: '/contenido/blog/$id/edit',
        sections: {},
        editSections: {}
    },
    permissions: { view: [], edit: [], create: [], delete: [] }
};

function renderEdit(
    initialValues: Record<string, unknown> = {},
    options: { readonly onSave?: (values: Record<string, unknown>) => Promise<void> } = {}
) {
    render(
        <EntityFormProvider
            config={config}
            initialValues={initialValues}
            userPermissions={[]}
            onSave={options.onSave}
        >
            <EntityEditContent entityType="post" />
        </EntityFormProvider>
    );
}

/** Submits the edit form and settles the post-failure render. */
async function submitEditForm() {
    await act(async () => {
        fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    });
}

beforeEach(() => {
    addToastMock.mockClear();
});

afterEach(() => {
    document.body.innerHTML = '';
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('EntityEditContent — failed save moves the focus to the summary (AC-F1-5.5)', () => {
    it('the summary container takes the focus after a client validation failure', async () => {
        // Arrange — required `title` empty: the save fails before any request.
        renderEdit({});

        // Act
        await submitEditForm();
        await waitFor(() => {
            expect(screen.getByTestId('form-error-summary')).toBeInTheDocument();
        });

        // Assert — once the re-render produced the summary, the focus is on it.
        await waitFor(() => {
            expect(screen.getByTestId('form-error-summary')).toHaveFocus();
        });
    });
});

describe('EntityEditContent — clicking a summary entry opens the section and focuses the field (AC-F1-5.5)', () => {
    it('re-opens the collapsed section and focuses the field control', async () => {
        // Arrange — both required fields empty: the failure opens BOTH sections.
        renderEdit({});
        await submitEditForm();
        await waitFor(() => {
            expect(screen.getAllByRole('textbox').length).toBe(2);
        });

        // The operator collapses the section again — the AC scenario starts
        // from a summary entry whose section is CLOSED.
        fireEvent.click(screen.getByTestId('accordion-header-contact-info'));
        expect(screen.getAllByRole('textbox').length).toBe(1);

        // Spy on the scroll order before triggering the navigation.
        const scrollCalls: string[] = [];
        const scrollSpy = vi
            .spyOn(window.HTMLElement.prototype, 'scrollIntoView')
            .mockImplementation(function recordScroll(this: HTMLElement) {
                scrollCalls.push(this.getAttribute('data-testid') ?? this.id ?? this.tagName);
            });

        // Act — click the summary entry of the collapsed section.
        fireEvent.click(screen.getByTestId('go-to-field-phone'));
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 150));
        });
        scrollSpy.mockRestore();

        // Assert — the section re-opened (input mounted) and the focus is on it.
        const phoneInput = document.getElementById('field-phone') as HTMLInputElement | null;
        expect(phoneInput).not.toBeNull();
        expect(phoneInput).toHaveFocus();

        // HOS-3904 H4: the accordion scrolls the section first; only then the
        // field takes focus (and re-centers itself). Reverting the navigation
        // to a single frame makes the field scroll run FIRST and this fails.
        const sectionIndex = scrollCalls.indexOf('accordion-section-contact-info');
        const fieldIndex = scrollCalls.indexOf('field-phone');
        expect(sectionIndex).toBeGreaterThanOrEqual(0);
        expect(fieldIndex).toBeGreaterThanOrEqual(0);
        expect(sectionIndex).toBeLessThan(fieldIndex);
    });
});

describe('EntityEditContent — the toast never echoes a technical message (HOS-3904, H5/H6)', () => {
    it('a rejected API save shows the friendly text, never the raw message', async () => {
        // Arrange — a 409 whose body message is English; the panel must resolve
        // it through the catalog, not echo it.
        const rejectingSave = vi.fn().mockRejectedValue(
            new ApiError('Unique constraint failed on the slug index', {
                status: 409,
                body: {
                    success: false,
                    error: {
                        code: 'CONFLICT',
                        message: 'Unique constraint failed on the slug index'
                    }
                }
            })
        );
        renderEdit({ title: 'Título', phone: '5491111111111' }, { onSave: rejectingSave });

        // Act
        await submitEditForm();

        // Assert
        await waitFor(() => {
            expect(addToastMock).toHaveBeenCalled();
        });
        const toast = addToastMock.mock.calls.at(-1)?.[0] as { title: string; message: string };
        expect(toast.message).not.toContain('Unique constraint');
        expect(toast.message).toContain('conflicto');
    });

    it('a browser TypeError (Safari offline) reads as a network failure, not raw', async () => {
        const failingSave = vi.fn().mockRejectedValue(new TypeError('Load failed'));
        renderEdit({ title: 'Título', phone: '5491111111111' }, { onSave: failingSave });

        await submitEditForm();

        await waitFor(() => {
            expect(addToastMock).toHaveBeenCalled();
        });
        const toast = addToastMock.mock.calls.at(-1)?.[0] as { title: string; message: string };
        expect(toast.message).toBe(
            'No hay conexión con el servidor. Revisá internet y probá de nuevo.'
        );
        expect(toast.message).not.toContain('Load failed');
    });

    it('a programming failure shows the generic text instead of the raw message', async () => {
        const failingSave = vi
            .fn()
            .mockRejectedValue(new TypeError('Cannot read properties of undefined (reading id)'));
        renderEdit({ title: 'Título', phone: '5491111111111' }, { onSave: failingSave });

        await submitEditForm();

        await waitFor(() => {
            expect(addToastMock).toHaveBeenCalled();
        });
        const toast = addToastMock.mock.calls.at(-1)?.[0] as { title: string; message: string };
        expect(toast.message).toBe('Ocurrió un error inesperado.');
        expect(toast.message).not.toContain('reading id');
    });
});
