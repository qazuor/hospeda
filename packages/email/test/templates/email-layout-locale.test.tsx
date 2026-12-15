/**
 * The user layout's optional `locale` (HOS-3050): document language, footer copy and
 * own-site footer links follow it, and a mail that passes none renders as before.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EmailLayout } from '../../src/templates/email-layout';

const render = (locale?: 'es' | 'en' | 'pt') =>
    renderToStaticMarkup(
        <EmailLayout
            previewText="x"
            {...(locale ? { locale } : {})}
        >
            <p>body</p>
        </EmailLayout>
    );

describe('EmailLayout locale', () => {
    it('defaults to the Spanish layout when no locale is passed', () => {
        const html = render();

        expect(html).toContain('lang="es"');
        expect(html).toContain('Elegí qué correos recibís');
        expect(html).toContain('/es/mi-cuenta/preferencias/');
        expect(html).toContain('tagline@2x.png');
        expect(html).toContain('alt="Descubrí el Litoral"');
        expect(html).toBe(render('es'));
    });

    it.each([
        ['en', 'Choose which emails you receive', 'Need help?'],
        ['pt', 'Escolha quais e-mails você recebe', 'Precisa de ajuda?']
    ] as const)('renders the %s footer and links under /%s/', (locale, preferences, help) => {
        const html = render(locale);

        expect(html).toContain(`lang="${locale}"`);
        expect(html).toContain(preferences);
        expect(html).toContain(help);
        expect(html).toContain(`/${locale}/mi-cuenta/preferencias/`);
        expect(html).toContain(`/${locale}/contacto/`);
        expect(html).not.toContain('Elegí qué correos recibís');
        // The tagline image only exists in Spanish: no Spanish header in en/pt.
        expect(html).not.toContain('tagline@2x.png');
        expect(html).not.toContain('Descubrí el Litoral');
        expect(html).not.toMatch(/hospeda\.com\.ar\/es\//);
    });
});
