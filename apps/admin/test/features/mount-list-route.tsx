import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render } from '@testing-library/react';

/** Mounts a production page with its search validator and an optional async parent guard. */
export function mountListRoute({
    path,
    url,
    component,
    validateSearch,
    beforeLoad
}: {
    path: string;
    url: string;
    component: React.ComponentType | undefined;
    validateSearch: (search: Record<string, unknown>) => object;
    beforeLoad?: () => Promise<void>;
}) {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed', beforeLoad });
    const list = createRoute({ getParentRoute: () => authed, path, component, validateSearch });
    const history = createMemoryHistory({ initialEntries: [url] });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list])]),
        history
    });
    render(<RouterProvider router={router} />);
    return history;
}
