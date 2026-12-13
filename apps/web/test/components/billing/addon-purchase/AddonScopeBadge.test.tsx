import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AddonScopeBadge } from '@/components/billing/addon-purchase/AddonScopeBadge';
import { ADDON_STORE_VERTICALS } from '@/lib/billing/addon-scope';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

function mount(
    locale: SupportedLocale,
    props: {
        scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER' | 'GLOBAL';
        verticals: string[];
    }
) {
    const { t } = createTranslations(locale);
    return render(
        <AddonScopeBadge
            {...props}
            allVerticals={ADDON_STORE_VERTICALS}
            t={t}
        />
    );
}

describe('AddonScopeBadge (HOS-2988)', () => {
    it.each([
        ['es', 'LISTING', 'Por ficha'],
        ['es', 'VERTICAL_SUBSCRIPTION', 'Por suscripción'],
        ['es', 'USER', 'Por cuenta'],
        ['en', 'LISTING', 'Per listing'],
        ['en', 'VERTICAL_SUBSCRIPTION', 'Per subscription'],
        ['en', 'GLOBAL', 'Per account'],
        ['pt', 'LISTING', 'Por anúncio'],
        ['pt', 'VERTICAL_SUBSCRIPTION', 'Por assinatura'],
        ['pt', 'USER', 'Por conta']
    ] as const)('says how a %s %s add-on attaches: «%s»', (locale, scopeType, text) => {
        mount(locale, { scopeType, verticals: ['accommodation'] });
        expect(screen.getByTestId('addon-scope-how')).toHaveTextContent(text);
    });

    it('names the vertical of a single-vertical add-on in each locale', () => {
        const { unmount } = mount('es', { scopeType: 'LISTING', verticals: ['venue'] });
        expect(screen.getByTestId('addon-scope-applies')).toHaveTextContent('Comer y salir');
        unmount();
        mount('en', { scopeType: 'LISTING', verticals: ['accommodation'] });
        expect(screen.getByTestId('addon-scope-applies')).toHaveTextContent('Accommodation');
    });

    it('lists the verticals of a multi-vertical add-on', () => {
        mount('es', { scopeType: 'LISTING', verticals: ['accommodation', 'venue'] });
        const text = screen.getByTestId('addon-scope-applies').textContent ?? '';
        expect(text).toContain('Alojamiento');
        expect(text).toContain('Comer y salir');
        expect(text).not.toContain('Experiencias');
    });

    it.each([
        ['es', 'Todas las verticales'],
        ['en', 'All verticals'],
        ['pt', 'Todas as verticais']
    ] as const)('says «all» in %s when the add-on covers every vertical', (locale, text) => {
        mount(locale, { scopeType: 'USER', verticals: [...ADDON_STORE_VERTICALS] });
        expect(screen.getByTestId('addon-scope-applies')).toHaveTextContent(text);
    });

    it('leaves the «applies to» pill out when no vertical is known, keeping the «how» in words', () => {
        mount('es', { scopeType: 'LISTING', verticals: [] });
        expect(screen.queryByTestId('addon-scope-applies')).toBeNull();
        expect(screen.getByTestId('addon-scope-how')).toHaveTextContent('Por ficha');
    });
});
