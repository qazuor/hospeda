/**
 * @file ai-settings-page.test.tsx
 * @description Regression tests for HOS-3018: the AI settings page must render the
 * stored provider / model / reasoning effort even when the credential model list
 * does not contain them, and must not wipe them on save.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../helpers/render-with-providers';

/** The page renders every AI feature card (about 1.7s locally), so CI shards need headroom over the 5s default. */
const HEAVY_PAGE_TIMEOUT_MS = 20_000;

const mutateAsync = vi.fn();
const state = vi.hoisted(() => ({
    settings: undefined as unknown,
    credentials: undefined as unknown
}));

vi.mock('@tanstack/react-router', () => ({
    createFileRoute: () => (options: { component: unknown }) => ({ options })
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}));
const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/features/ai-settings', async (importActual) => ({
    ...(await importActual<Record<string, unknown>>()),
    useAiSettingsQuery: () => ({ data: state.settings, isLoading: false, error: null }),
    useAiCredentialsQuery: () => ({ data: state.credentials }),
    useUpdateAiSettingsMutation: () => ({ mutateAsync, isPending: false })
}));

import { ALL_FEATURES } from '@/routes/_authed/ai/-components/ai-settings-features.utils';
import { Route } from '@/routes/_authed/ai/settings';

const feature = (overrides: Record<string, unknown> = {}) => ({
    enabled: true,
    primaryProvider: 'openai',
    fallbackChain: [],
    model: 'gpt-6-luna',
    params: { reasoningEffort: 'none' },
    ...overrides
});

const buildSettings = () => ({
    key: 'global',
    updatedAt: '',
    updatedBy: '',
    value: {
        providers: { openai: { enabled: true }, stub: { enabled: true } },
        features: Object.fromEntries(ALL_FEATURES.map((id) => [id, feature()]))
    }
});

const Page = (Route as unknown as { options: { component: React.ComponentType } }).options
    .component;

describe('AI settings page (HOS-3018)', () => {
    beforeEach(() => {
        mutateAsync.mockReset();
        addToast.mockReset();
        state.settings = buildSettings();
        state.credentials = [
            {
                id: '1',
                providerId: 'openai',
                label: null,
                metadata: { models: ['gpt-4o-mini', 'gpt-5.5'] },
                createdAt: '',
                updatedAt: ''
            }
        ];
    });

    it(
        'shows the stored provider, model and effort even when the model is not listed',
        async () => {
            renderWithProviders(<Page />);
            await waitFor(() => expect(screen.getAllByText(/OpenAI/).length).toBeGreaterThan(0));
            expect(screen.queryByText('Seleccioná un proveedor...')).toBeNull();
            expect(screen.queryByText('Seleccioná un modelo...')).toBeNull();
            expect(screen.getAllByText(/gpt-6-luna/).length).toBeGreaterThanOrEqual(
                ALL_FEATURES.length
            );
            expect(screen.getAllByText('none').length).toBeGreaterThanOrEqual(ALL_FEATURES.length);
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'marks a stored model missing from the credential list as not listed',
        async () => {
            renderWithProviders(<Page />);
            await waitFor(() =>
                expect(screen.getAllByText(/settings\.notListed/).length).toBeGreaterThanOrEqual(
                    ALL_FEATURES.length
                )
            );
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'keeps stored values on save when the user touches nothing but one field',
        async () => {
            mutateAsync.mockResolvedValue(buildSettings());
            renderWithProviders(<Page />);
            const temp = (await screen.findAllByLabelText('Temperature'))[0] as HTMLInputElement;
            fireEvent.change(temp, { target: { value: '1' } });
            fireEvent.submit(temp.closest('form') as HTMLFormElement);
            await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
            const sent = mutateAsync.mock.calls[0]?.[0] as ReturnType<
                typeof buildSettings
            >['value'];
            for (const id of ALL_FEATURES) {
                const f = sent.features[id as keyof typeof sent.features] as ReturnType<
                    typeof feature
                >;
                expect(f.primaryProvider).toBe('openai');
                expect(f.model).toBe('gpt-6-luna');
                expect(f.params.reasoningEffort).toBe('none');
            }
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'refuses to save when a feature has no provider or model',
        async () => {
            const s = buildSettings();
            (s.value.features as Record<string, unknown>).chat = feature({ primaryProvider: '' });
            state.settings = s;
            renderWithProviders(<Page />);
            const temp = (await screen.findAllByLabelText('Temperature'))[0] as HTMLInputElement;
            fireEvent.change(temp, { target: { value: '1' } });
            fireEvent.submit(temp.closest('form') as HTMLFormElement);
            await waitFor(() => expect(addToast).toHaveBeenCalledTimes(1));
            expect(addToast.mock.calls[0]?.[0]).toMatchObject({ variant: 'error' });
            expect(mutateAsync).not.toHaveBeenCalled();
        },
        HEAVY_PAGE_TIMEOUT_MS
    );
});
