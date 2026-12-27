/**
 * @file hos2667-visual-bugs.test.tsx
 * @description Regression tests for the visual bugs found in the public-web
 * smoke (HOS-2667): the behaviour fixes, rendered for real. The style fixes are source
 * contracts in `hos2667-visual-bugs.guard.test.ts` (HOS-2799 T-7.6 split them out).
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockStore = vi.hoisted(() => ({ value: { ids: [] as string[] } }));
vi.mock('@/store/compare-store', () => ({ useCompareStore: () => mockStore.value }));
const mockGuard = vi.hoisted(() => ({ canCompare: true }));
vi.mock('@/hooks/useCompareGuard', () => ({ useCompareGuard: () => mockGuard }));
vi.mock('@/lib/i18n', () => ({
    createTranslations: () => ({
        t: (key: string) => key,
        tPlural: (key: string, count: number) => `${key}:${count}`
    })
}));

describe('HOS-2667 comparison', async () => {
    const { CompareCount } = await import('@/components/shared/compare/CompareCount.client');

    it('shows no «Comparás N» label while the matrix is empty (one item)', () => {
        mockStore.value = { ids: ['a'] };
        const { container } = render(<CompareCount locale="es" />);
        expect(container).toBeEmptyDOMElement();
    });

    it('shows no count to someone who cannot compare (the matrix shows its gate)', () => {
        mockStore.value = { ids: ['a', 'b'] };
        mockGuard.canCompare = false;
        const { container } = render(<CompareCount locale="es" />);
        expect(container).toBeEmptyDOMElement();
        mockGuard.canCompare = true;
    });

    it('shows the label once two items make a comparison', () => {
        mockStore.value = { ids: ['a', 'b'] };
        render(<CompareCount locale="es" />);
        expect(screen.getByText('accommodations.comparison.page.count:2')).toBeTruthy();
    });
});
