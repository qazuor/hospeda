import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AccountBusinessesBlock } from '../../../src/components/account/AccountBusinessesBlock';
import type { AccountZoneLink } from '../../../src/lib/account-nav-shell';

const LINKS: readonly AccountZoneLink[] = [
    { id: 'anfitrion', href: 'mi-cuenta/host-dashboard', i18nKey: 'account.nav.properties' },
    {
        id: 'comercio-venue',
        href: 'mi-cuenta/comercio?vertical=venue',
        i18nKey: 'account.nav.myVenues'
    },
    { id: 'proveedor', href: 'mi-cuenta/proveedor', i18nKey: 'account.nav.provider' }
];

describe('AccountBusinessesBlock', () => {
    it.each([
        ['es', 'Tus negocios', ['Mis alojamientos', 'Mis locales', 'Mi ficha de proveedor']],
        ['en', 'Your businesses', ['My accommodations', 'My venues', 'My provider listing']],
        ['pt', 'Seus negócios', ['Meus alojamentos', 'Meus locais', 'Minha ficha de fornecedor']]
    ] as const)('renders a titled, named list in %s', (locale, title, labels) => {
        render(
            <AccountBusinessesBlock
                locale={locale}
                links={LINKS}
            />
        );
        const list = screen.getByRole('list', { name: title });
        const links = within(list).getAllByRole('link');
        expect(links.map((link) => link.textContent)).toEqual(labels);
        expect(links[1]).toHaveAttribute('href', `/${locale}/mi-cuenta/comercio/?vertical=venue`);
    });

    it('gives each row a hidden icon and a hidden trailing chevron, and stays keyboard-focusable', () => {
        render(
            <AccountBusinessesBlock
                locale="es"
                links={LINKS}
            />
        );
        for (const link of screen.getAllByRole('link')) {
            const svgs = link.querySelectorAll('svg');
            expect(svgs).toHaveLength(2);
            for (const svg of svgs) expect(svg).toHaveAttribute('aria-hidden', 'true');
            link.focus();
            expect(link).toHaveFocus();
        }
    });

    it('does not add a second navigation landmark', () => {
        render(
            <AccountBusinessesBlock
                locale="es"
                links={LINKS}
            />
        );
        expect(screen.queryByRole('navigation')).toBeNull();
    });

    it('renders nothing when the person has no business', () => {
        const { container } = render(
            <AccountBusinessesBlock
                locale="es"
                links={[]}
            />
        );
        expect(container).toBeEmptyDOMElement();
    });
});
