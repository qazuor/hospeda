/**
 * `/auth` redirects around the admin login (HOS-2766 T-066, AC-13).
 *
 * - The bare `/auth/` path lands on the admin login (`/auth/signin`), no
 *   longer on the admin root that used to bounce guests to the web signin.
 * - The `/auth` layout sends an already signed-in admin away from
 *   `/auth/signin` to `/` (the dashboard): `signin` is deliberately NOT one of
 *   the layout's exceptions. `forbidden` and `change-password` still are.
 * - The `/auth` not-found page's sign-in link points at the admin login
 *   (`/auth/signin`), not at the admin root (T-092).
 */

import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchAuthSessionMock = vi.hoisted(() => vi.fn());
const linkPropsSeen = vi.hoisted((): Array<Record<string, unknown>> => []);

vi.mock('@tanstack/react-router', () => ({
    createFileRoute:
        (_path: string) =>
        <T extends Record<string, unknown>>(options: T) =>
            options,
    redirect: (options: Record<string, unknown>) => ({ redirected: options }),
    Link: (props: Record<string, unknown>) => {
        linkPropsSeen.push(props);
        return null;
    },
    Outlet: () => null
}));

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));

vi.mock('@/lib/auth-session', () => ({ fetchAuthSession: fetchAuthSessionMock }));

const { Route: AuthIndexRoute } = await import('../../../src/routes/auth/index');
const { Route: AuthLayoutRoute } = await import('../../../src/routes/auth');

type BeforeLoad = (ctx: { location: { pathname: string } }) => unknown;

const runBeforeLoad = async (route: unknown, pathname: string): Promise<unknown> => {
    const { beforeLoad } = route as { beforeLoad: BeforeLoad };
    try {
        return { returned: await beforeLoad({ location: { pathname } }) };
    } catch (thrown) {
        return thrown;
    }
};

describe('/auth/ index', () => {
    it('redirects to the admin signin', async () => {
        expect(await runBeforeLoad(AuthIndexRoute, '/auth/')).toEqual({
            redirected: { to: '/auth/signin' }
        });
    });
});

describe('/auth layout', () => {
    beforeEach(() => {
        fetchAuthSessionMock.mockReset();
    });

    it('sends a signed-in admin away from /auth/signin to /', async () => {
        fetchAuthSessionMock.mockResolvedValue({ isAuthenticated: true });

        expect(await runBeforeLoad(AuthLayoutRoute, '/auth/signin')).toEqual({
            redirected: { to: '/' }
        });
    });

    it('lets a guest reach /auth/signin', async () => {
        const authState = { isAuthenticated: false };
        fetchAuthSessionMock.mockResolvedValue(authState);

        expect(await runBeforeLoad(AuthLayoutRoute, '/auth/signin')).toEqual({
            returned: authState
        });
    });

    it('keeps forbidden and change-password reachable with a session', async () => {
        const authState = { isAuthenticated: true };
        fetchAuthSessionMock.mockResolvedValue(authState);

        for (const pathname of ['/auth/forbidden', '/auth/change-password']) {
            expect(await runBeforeLoad(AuthLayoutRoute, pathname), pathname).toEqual({
                returned: authState
            });
        }
    });
});

describe('/auth not-found page', () => {
    it('links its sign-in button to the admin signin', () => {
        // Arrange
        linkPropsSeen.length = 0;
        const { notFoundComponent } = AuthLayoutRoute as unknown as {
            notFoundComponent: FunctionComponent;
        };

        // Act
        renderToStaticMarkup(createElement(notFoundComponent));

        // Assert
        expect(linkPropsSeen.map((props) => props.to)).toEqual(['/auth/signin']);
    });
});
