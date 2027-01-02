import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@tanstack/react-router');

vi.mock('@tanstack/react-devtools', () => ({
    TanStackDevtools: ({ plugins }: { plugins?: { id: string; render: ReactNode }[] }) => (
        <div>
            {plugins?.map(({ id, render }) => (
                <div key={id}>{render}</div>
            ))}
        </div>
    )
}));

vi.mock('@tanstack/react-query-devtools', () => ({
    ReactQueryDevtoolsPanel: () => <div>Query panel</div>
}));

vi.mock('@tanstack/react-router-devtools', () => ({
    TanStackRouterDevtoolsPanel: () => <div>Router panel</div>
}));

describe('DevtoolsGate', () => {
    afterEach(() => {
        cleanup();
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    it('mounts both TanStack panels in development', async () => {
        vi.stubEnv('PROD', false);
        vi.stubEnv('DEV', true);
        const { DevtoolsGate } = await import('../../src/components/DevtoolsGate');

        render(<DevtoolsGate />);

        expect(await screen.findByText('Query panel')).toBeInTheDocument();
        expect(await screen.findByText('Router panel')).toBeInTheDocument();
    });

    it('renders nothing in production when NODE_ENV is undefined', async () => {
        vi.stubEnv('PROD', true);
        vi.stubEnv('DEV', false);
        vi.stubEnv('NODE_ENV', undefined);
        const { DevtoolsGate } = await import('../../src/components/DevtoolsGate');

        const { container } = render(<DevtoolsGate />);

        expect(container).toBeEmptyDOMElement();
    });
});
