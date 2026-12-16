/**
 * @file BasicInfoSection.rich-description-gate.test.tsx
 * @description HOS-2729: the "Descripción ampliada" editor of a venue or experience sits behind
 * `can_use_rich_description` of the listing's OWN vertical, as in accommodation. Basico keeps
 * the plain "Descripción" and sees the upgrade nudge; Pro and Premium keep the formatted editor.
 */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicInfoSection } from '../../../../src/components/listing/editor/BasicInfoSection.client';
import { buildEditData } from './edit-data-fixture';

const entitlements = vi.hoisted(() => ({
    has: vi.fn<(key: string) => boolean>(),
    verticals: [] as string[]
}));

vi.mock('@/hooks/useMyEntitlements', () => ({
    useMyEntitlements: ({ vertical }: { vertical: string }) => {
        entitlements.verticals.push(vertical);
        return {
            has: entitlements.has,
            limit: () => 0,
            draftLimit: () => 0,
            isLoading: false,
            error: null
        };
    }
}));

vi.mock('@/components/host/editor/RichTextEditor.client', () => ({
    RichTextEditor: (props: Record<string, unknown>) => (
        <textarea
            aria-label={props.ariaLabel as string | undefined}
            value={props.value as string}
            onChange={() => undefined}
        />
    )
}));

const DESTINATION_1 = '11111111-1111-4111-8111-111111111111';

function renderSection(vertical: 'venue' | 'experience') {
    return render(
        <BasicInfoSection
            locale="es"
            vertical={vertical}
            data={buildEditData()}
            destinations={[{ id: DESTINATION_1, name: 'Concepción del Uruguay' }]}
            destinationsLoadFailed={false}
            errors={{}}
            onFieldChange={vi.fn()}
        />
    );
}

describe.each([
    'venue',
    'experience'
] as const)('BasicInfoSection rich description gate (%s)', (vertical) => {
    beforeEach(() => {
        entitlements.has.mockReset();
        entitlements.verticals.length = 0;
    });

    it('hides the formatted editor and shows the upgrade nudge when the plan lacks the key', () => {
        // Arrange
        entitlements.has.mockReturnValue(false);

        // Act
        renderSection(vertical);

        // Assert
        expect(screen.queryByLabelText('Descripción ampliada')).toBeNull();
        expect(screen.getByRole('link', { name: /mejorar plan/i }).getAttribute('href')).toContain(
            vertical === 'venue' ? 'planes/comer-y-salir/precios' : 'planes/experiencias/precios'
        );
        // the plain description is still editable
        expect(screen.getAllByRole('textbox').length).toBeGreaterThan(0);
    });

    it('keeps the formatted editor when the plan grants the key, asked for its own vertical', () => {
        // Arrange
        entitlements.has.mockImplementation((key) => key === 'can_use_rich_description');

        // Act
        renderSection(vertical);

        // Assert
        expect(screen.getByLabelText('Descripción ampliada')).toBeTruthy();
        expect(entitlements.verticals.every((value) => value === vertical)).toBe(true);
    });
});
