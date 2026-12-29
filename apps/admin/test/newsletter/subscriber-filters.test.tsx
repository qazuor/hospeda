import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../packages/i18n/src/locales/en/admin-newsletter.json';
import es from '../../../../packages/i18n/src/locales/es/admin-newsletter.json';
import pt from '../../../../packages/i18n/src/locales/pt/admin-newsletter.json';
import { SubscriberFilters } from '../../src/routes/_authed/comunicacion/newsletter/suscriptores/-components/SubscriberFilters';

const translate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-translations', () => ({ useTranslations: () => ({ t: translate }) }));

describe('SubscriberFilters', () => {
    it.each([
        [en, 'Signup default'],
        [es, 'Predeterminado al registrarse'],
        [pt, 'Padrão no cadastro']
    ])('renders the localized signup default option', (catalog, label) => {
        translate.mockImplementation((key: string) => {
            const path = key.split('.').slice(1);
            return path.reduce<unknown>(
                (node, part) => (node as Record<string, unknown>)?.[part],
                catalog
            );
        });
        render(
            <SubscriberFilters
                value={{ subscriberStatus: '', locale: '', source: '', emailSearch: '' }}
                onChange={vi.fn()}
            />
        );

        expect(screen.getByRole('option', { name: label })).toHaveAttribute(
            'value',
            'signup_default'
        );
    });
});
