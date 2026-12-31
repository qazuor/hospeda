import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../packages/i18n/src/locales/es/admin-newsletter.json';
import { SubscriberFilters } from '../../src/routes/_authed/comunicacion/newsletter/suscriptores/-components/SubscriberFilters';

const translate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-translations', () => ({ useTranslations: () => ({ t: translate }) }));

describe('SubscriberFilters', () => {
    it('renders the Spanish signup default option', () => {
        const label = 'Predeterminado al registrarse';
        translate.mockImplementation((key: string) => {
            const path = key.split('.').slice(1);
            return path.reduce<unknown>(
                (node, part) => (node as Record<string, unknown>)?.[part],
                es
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
