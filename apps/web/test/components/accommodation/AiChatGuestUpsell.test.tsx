/**
 * AiChatGuestUpsell (HOS-2674): the guest sees the floor-plan allowance worded as
 * a calendar month shared across verticals, and the component never calls the
 * network (no usage endpoint for a guest).
 */
import { render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiChatGuestUpsell } from '@/components/accommodation/AiChatGuestUpsell';

const renderUpsell = (monthlyQuota: number | undefined, locale: 'es' | 'en' | 'pt' = 'es') =>
    render(
        <AiChatGuestUpsell
            entityType="accommodation"
            locale={locale}
            returnUrl="/es/alojamientos/x/"
            primaryRef={createRef<HTMLAnchorElement>()}
            monthlyQuota={monthlyQuota}
        />
    );

describe('AiChatGuestUpsell calendar-month copy', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('should say the allowance is per calendar month, shared, and renews on the 1st', () => {
        // Arrange + Act
        renderUpsell(5);

        // Assert
        const text = screen.getByText(/hasta 5 veces por mes calendario/).textContent ?? '';
        expect(text).toContain('entre todos los alojamientos, locales y experiencias');
        expect(text).toContain('Se renueva el día 1 de cada mes');
    });

    it('should use the singular form for one question', () => {
        renderUpsell(1);
        expect(screen.getByText(/hasta 1 vez por mes calendario/)).toBeTruthy();
    });

    it.each([
        ['en', /up to 5 questions per calendar month/],
        ['pt', /até 5 perguntas por mês calendário/]
    ] as const)('should be worded as a calendar month in %s', (locale, pattern) => {
        renderUpsell(5, locale);
        expect(screen.getByText(pattern)).toBeTruthy();
    });

    it('should not call the network', () => {
        // Arrange
        const fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);

        // Act
        renderUpsell(5);

        // Assert
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});
