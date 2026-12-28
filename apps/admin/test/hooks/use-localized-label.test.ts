/**
 * Tests for useLocalizedLabel: it reads both label forms and ignores the locale,
 * because the panel is Spanish only.
 *
 * @see apps/admin/src/hooks/use-localized-label.ts
 */

import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useLocalizedLabel } from '@/hooks/use-localized-label';

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key, locale: 'en' })
}));

describe('useLocalizedLabel', () => {
    it('returns a plain string label as is', () => {
        const { result } = renderHook(() => useLocalizedLabel('Catálogo'));
        expect(result.current).toBe('Catálogo');
    });

    it('returns the Spanish text of the object form, whatever the locale is', () => {
        const { result } = renderHook(() =>
            useLocalizedLabel({ es: 'Catálogo', en: 'Catalog', pt: 'Catálogo PT' })
        );
        expect(result.current).toBe('Catálogo');
    });
});
