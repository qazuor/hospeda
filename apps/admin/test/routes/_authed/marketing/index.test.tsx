/**
 * @file Marketing hub route test (HOS-66 T-026, AC-7).
 *
 * Verifies the `/marketing` landing page links to newsletter campaigns
 * without exposing any social publishing routes.
 */

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import * as mod from '../../../../src/routes/_authed/marketing/index';

describe('Route /_authed/marketing/', () => {
    it('links to newsletter campaigns and does not link to social publishing', () => {
        const Page = (mod.Route as unknown as { options: { component: React.ComponentType } })
            .options.component;

        render(<Page />);

        const newsletterLink = screen.getByRole('link', {
            name: /admin-pages\.marketing\.newsletter\.title/
        });
        expect(newsletterLink).toHaveAttribute('href', '/comunicacion/newsletter/campanas');
        for (const link of screen.getAllByRole('link')) {
            expect(link.getAttribute('href')).not.toMatch(/^\/social(?:\/|[?#]|$)/);
        }
    });
});
