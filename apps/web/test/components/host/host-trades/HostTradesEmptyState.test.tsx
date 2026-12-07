/**
 * Regression tests for HOS-2749: the providers directory answered 500 when it
 * had no providers because `.astro` passed JSX as `icon`/`action` to the React
 * EmptyState. The wrapper and `actionLink` take plain data instead.
 */

import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EmptyState } from '../../../../src/components/account/ui';
import { HostTradesEmptyState } from '../../../../src/components/host/host-trades/HostTradesEmptyState';

describe('HostTradesEmptyState', () => {
    it('renders the directory empty state with icon, title and description', () => {
        const html = renderToString(
            <HostTradesEmptyState
                icon="building"
                title="Todavia no hay proveedores"
                description="Volve pronto"
            />
        );
        expect(html).toContain('Todavia no hay proveedores');
        expect(html).toContain('Volve pronto');
        expect(html).toContain('<svg');
    });

    it('renders the lock icon and a link action from plain data', () => {
        render(
            <HostTradesEmptyState
                icon="lock"
                title="No encontramos este proveedor"
                action={{
                    href: '/es/mi-cuenta/directorio-proveedores/',
                    label: 'Volver',
                    variant: 'secondary'
                }}
            />
        );
        const link = screen.getByRole('link', { name: 'Volver' });
        expect(link).toHaveAttribute('href', '/es/mi-cuenta/directorio-proveedores/');
    });

    it('renders without icon or action', () => {
        render(<HostTradesEmptyState title="Vacio" />);
        expect(screen.getByRole('heading', { name: 'Vacio' })).toBeInTheDocument();
        expect(screen.queryByRole('link')).toBeNull();
    });
});

describe('EmptyState actionLink', () => {
    it('renders a LinkButton from plain data', () => {
        render(
            <EmptyState
                title="Sin ficha"
                actionLink={{ href: '/es/sumate/partner', label: 'Sumate' }}
            />
        );
        expect(screen.getByRole('link', { name: 'Sumate' })).toHaveAttribute(
            'href',
            '/es/sumate/partner'
        );
    });

    it('prefers an explicit action element over actionLink', () => {
        render(
            <EmptyState
                title="Sin ficha"
                action={<button type="button">Custom</button>}
                actionLink={{ href: '/x', label: 'Ignored' }}
            />
        );
        expect(screen.getByRole('button', { name: 'Custom' })).toBeInTheDocument();
        expect(screen.queryByRole('link')).toBeNull();
    });
});
