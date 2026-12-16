/**
 * @file compare-vertical-surfaces.hos3128.test.tsx
 * @description The comparator surfaces driven per vertical (HOS-3128): the
 * floating bar, the whole-card selection overlay and the compare-mode toggle
 * read and write THEIR vertical's store, link to THEIR comparison page and use
 * THEIR copy. Real i18n and real stores; only the entitlement guard is mocked.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompareBar } from '../../../../src/components/shared/compare/CompareBar.client';
import { CompareCardSelect } from '../../../../src/components/shared/compare/CompareCardSelect.client';
import { CompareModeToggle } from '../../../../src/components/shared/compare/CompareModeToggle.client';
import { getCompareStore } from '../../../../src/store/compare-store';
import { COMPARE_VERTICALS } from '../../../../src/store/compare-verticals';

const mocks = vi.hoisted(() => ({
    entitlements: {
        has: (_key: string) => true,
        limit: (_key: string) => 2,
        isLoading: false,
        plan: null,
        error: null
    }
}));

vi.mock('../../../../src/hooks/useMyEntitlements', () => ({
    useMyEntitlements: () => mocks.entitlements
}));
vi.mock('../../../../src/components/shared/compare/CompareBar.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('../../../../src/components/shared/compare/CompareCardSelect.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('../../../../src/components/shared/compare/CompareModeToggle.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('../../../../src/store/toast-store', () => ({ addToast: vi.fn() }));

const reset = (): void => {
    for (const vertical of COMPARE_VERTICALS) {
        getCompareStore(vertical).clear();
        getCompareStore(vertical).setMode(false);
    }
    localStorage.clear();
};

describe('CompareBar per vertical', () => {
    beforeEach(reset);
    afterEach(reset);

    it('shows the venue selection, venue copy and the venue comparison link', () => {
        // Arrange
        getCompareStore('venue').add('v-1', { name: 'Parrilla Sur' });
        getCompareStore('venue').add('v-2', { name: 'Café Centro' });
        getCompareStore('accommodation').add('a-1');

        // Act
        render(
            <CompareBar
                locale="es"
                vertical="venue"
            />
        );

        // Assert
        expect(screen.getByText('Comparás 2 de 2')).toBeTruthy();
        expect(screen.getByLabelText('Comparar locales')).toBeTruthy();
        expect(screen.getByRole('link', { name: /Ver comparación/ }).getAttribute('href')).toBe(
            '/es/comer-y-salir/comparar/'
        );
    });

    it('removes and clears only its own vertical', () => {
        // Arrange
        getCompareStore('experience').add('e-1', { name: 'Kayak' });
        getCompareStore('experience').add('e-2', { name: 'Paseo' });
        getCompareStore('venue').add('v-1');
        render(
            <CompareBar
                locale="es"
                vertical="experience"
            />
        );

        // Act
        fireEvent.click(screen.getAllByRole('button', { name: /Quitar/ })[0] as HTMLElement);
        fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));

        // Assert
        expect(getCompareStore('experience').getSnapshot().ids).toEqual([]);
        expect(getCompareStore('venue').getSnapshot().ids).toEqual(['v-1']);
    });

    it('renders nothing for a vertical with no selection even if others have one', () => {
        getCompareStore('accommodation').add('a-1');

        render(
            <CompareBar
                locale="es"
                vertical="experience"
            />
        );

        expect(screen.queryByRole('link', { name: /Ver comparación/ })).toBeNull();
    });
});

describe('CompareCardSelect per vertical', () => {
    beforeEach(reset);
    afterEach(reset);

    it('renders nothing while the vertical compare mode is off, even if another one is on', () => {
        getCompareStore('accommodation').setMode(true);

        const { container } = render(
            <CompareCardSelect
                vertical="venue"
                accommodationId="v-1"
                accommodationName="Parrilla Sur"
                locale="es"
            />
        );

        expect(container.firstChild).toBeNull();
    });

    it('toggles its own vertical store and stops at the plan cap', () => {
        // Arrange
        getCompareStore('experience').setMode(true);
        const renderCard = (id: string) =>
            render(
                <CompareCardSelect
                    vertical="experience"
                    accommodationId={id}
                    accommodationName={`Experiencia ${id}`}
                    locale="es"
                />
            );

        // Act
        for (const id of ['e-1', 'e-2', 'e-3']) {
            const { unmount } = renderCard(id);
            fireEvent.click(screen.getByRole('checkbox'));
            unmount();
        }

        // Assert: the cap of the plan (2) holds for experiences too.
        expect(getCompareStore('experience').getSnapshot().ids).toEqual(['e-1', 'e-2']);
        expect(getCompareStore('accommodation').getSnapshot().ids).toEqual([]);
    });
});

describe('CompareModeToggle per vertical', () => {
    beforeEach(reset);
    afterEach(reset);

    it('toggles only its vertical and says so in its own words', () => {
        // Act
        render(
            <CompareModeToggle
                locale="es"
                vertical="venue"
            />
        );
        fireEvent.click(screen.getByRole('button', { name: /Comparar locales/ }));

        // Assert
        expect(getCompareStore('venue').getModeSnapshot()).toBe(true);
        expect(getCompareStore('accommodation').getModeSnapshot()).toBe(false);
        expect(getCompareStore('experience').getModeSnapshot()).toBe(false);
    });
});
