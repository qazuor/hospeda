/**
 * @file ai-settings-page.cold-load.test.tsx
 * @description Regression test for HOS-3033: on a full page load the settings query
 * resolves AFTER the first render. The form must show a loading state until then,
 * and afterwards the stored values, never the defaults. Uses the real query hooks.
 */
import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../helpers/render-with-providers';

const HEAVY_PAGE_TIMEOUT_MS = 20_000;

const api = vi.hoisted(() => ({
    resolveSettings: undefined as undefined | ((value: unknown) => void),
    resolveCredentials: undefined as undefined | ((value: unknown) => void)
}));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: { component: unknown }) => ({ options })
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/lib/api/client', () => ({
    fetchApi: ({ path }: { path: string }) => {
        if (path.endsWith('/api/v1/admin/ai/settings')) {
            return new Promise((resolve) => {
                api.resolveSettings = (data) => resolve({ data: { data } });
            });
        }
        return new Promise((resolve) => {
            api.resolveCredentials = (data) => resolve({ data: { data } });
        });
    }
}));

import { ALL_FEATURES } from '@/routes/_authed/ia/-components/ai-settings-features.utils';
import { Route } from '@/routes/_authed/ia/ajustes';

const Page = (Route as unknown as { options: { component: React.ComponentType } }).options
    .component;

const storedSettings = () => ({
    key: 'global',
    updatedAt: '',
    updatedBy: '',
    value: {
        providers: { openai: { enabled: true }, stub: { enabled: true } },
        features: Object.fromEntries(
            ALL_FEATURES.map((id) => [
                id,
                {
                    enabled: true,
                    primaryProvider: 'openai',
                    fallbackChain: [],
                    model: 'gpt-6-luna',
                    params: { reasoningEffort: 'low' }
                }
            ])
        )
    }
});

describe('AI settings page cold load (HOS-3033)', () => {
    beforeEach(() => {
        api.resolveSettings = undefined;
        api.resolveCredentials = undefined;
    });

    it(
        'shows a loading state first and then the stored values, never the defaults',
        async () => {
            renderWithProviders(<Page />);

            // Before the query resolves: no form fields, no defaults posing as real data.
            expect(screen.queryAllByLabelText('Temperature')).toHaveLength(0);
            expect(screen.queryAllByText('Stub (test)')).toHaveLength(0);
            await waitFor(() => expect(api.resolveSettings).toBeDefined());

            api.resolveSettings?.(storedSettings());

            await screen.findAllByLabelText('Temperature');

            // The credentials query lands AFTER the settings (a different request, a
            // different latency). Its re-render must not bring the defaults back.
            await waitFor(() => expect(api.resolveCredentials).toBeDefined());
            api.resolveCredentials?.([
                {
                    id: '1',
                    providerId: 'openai',
                    label: null,
                    metadata: { models: ['gpt-4o-mini'] },
                    createdAt: '',
                    updatedAt: ''
                }
            ]);
            await waitFor(() =>
                expect(screen.getAllByText(/settings\.notListed/).length).toBeGreaterThan(0)
            );
            await waitFor(() => {
                expect(screen.getAllByDisplayValue('gpt-6-luna').length).toBeGreaterThanOrEqual(
                    ALL_FEATURES.length
                );
            });
            expect(screen.getAllByText(/OpenAI/).length).toBeGreaterThan(0);
            expect(screen.getAllByText('low').length).toBeGreaterThanOrEqual(ALL_FEATURES.length);
            expect(screen.queryAllByText('Stub (test)')).toHaveLength(0);
            for (const sw of screen.getAllByRole('switch')) {
                expect(sw).toHaveAttribute('aria-checked', 'true');
            }
        },
        HEAVY_PAGE_TIMEOUT_MS
    );
});
