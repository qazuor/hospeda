import { describe, expect, it } from 'vitest';
import { buildHeaderNavLinks } from '../../../src/lib/navigation/header-nav-links';

const t = (key: string): string => key;

describe('buildHeaderNavLinks', () => {
    it('keeps Contacto out of the desktop bar', () => {
        // Arrange / Act
        const { desktop } = buildHeaderNavLinks({ locale: 'es', t });

        // Assert
        expect(desktop.some((link) => link.href.includes('/contacto/'))).toBe(false);
        expect(desktop.map((link) => link.label)).not.toContain('nav.contact');
    });

    it('keeps Contacto in the mobile menu, as the last item', () => {
        const { mobile } = buildHeaderNavLinks({ locale: 'es', t });

        expect(mobile.at(-1)).toEqual({ label: 'nav.contact', href: '/es/contacto/' });
    });

    it('makes mobile exactly desktop plus Contacto (mobile is unchanged)', () => {
        const { desktop, mobile } = buildHeaderNavLinks({ locale: 'es', t });

        expect(mobile.slice(0, -1)).toEqual(desktop);
        expect(mobile).toHaveLength(desktop.length + 1);
    });

    it('localizes hrefs per locale', () => {
        const { desktop } = buildHeaderNavLinks({ locale: 'en', t });

        expect(desktop[0]?.href).toBe('/en/alojamientos/');
    });

    it('keeps the venue submenu children on desktop', () => {
        const { desktop } = buildHeaderNavLinks({ locale: 'es', t });

        const venue = desktop.find((link) => link.label === 'nav.venue');
        expect(venue?.children?.length).toBeGreaterThan(0);
    });
});
