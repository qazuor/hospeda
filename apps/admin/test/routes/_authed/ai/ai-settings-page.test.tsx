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
    isLoading: false,
    error: null as unknown,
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
    useAiSettingsQuery: () => ({
        data: state.settings,
        isLoading: state.isLoading,
        error: state.error
    }),
    useAiCredentialsQuery: () => ({ data: state.credentials }),
    useUpdateAiSettingsMutation: () => ({ mutateAsync, isPending: false })
}));

import { ALL_FEATURES } from '@/routes/_authed/ia/-components/ai-settings-features.utils';
import { Route } from '@/routes/_authed/ia/ajustes';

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
        state.isLoading = false;
        state.error = null;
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
            const alert = await screen.findByRole('alert');
            expect(alert).toHaveTextContent('Chat (alojamientos): Proveedor principal');
            expect(mutateAsync).not.toHaveBeenCalled();
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'keeps the draft and shows the reason when the server refuses',
        async () => {
            mutateAsync.mockRejectedValue(new Error('El modelo no existe'));
            renderWithProviders(<Page />);
            const temp = (await screen.findAllByLabelText('Temperature'))[0] as HTMLInputElement;
            fireEvent.change(temp, { target: { value: '1' } });
            fireEvent.submit(temp.closest('form') as HTMLFormElement);
            expect(await screen.findByRole('alert')).toHaveTextContent('El modelo no existe');
            expect(temp.value).toBe('1');
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'keeps unsaved changes when the settings are fetched again',
        async () => {
            const { rerender } = renderWithProviders(<Page />);
            const temp = (await screen.findAllByLabelText('Temperature'))[0] as HTMLInputElement;
            fireEvent.change(temp, { target: { value: '1' } });
            state.settings = buildSettings();
            rerender(<Page />);
            expect(temp.value).toBe('1');
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'focuses the refused number and does not save',
        async () => {
            renderWithProviders(<Page />);
            const temp = (await screen.findAllByLabelText('Temperature'))[0] as HTMLInputElement;
            fireEvent.change(temp, { target: { value: '99' } });
            fireEvent.submit(temp.closest('form') as HTMLFormElement);
            expect(await screen.findByRole('alert')).toBeVisible();
            await waitFor(() => expect(temp).toHaveFocus());
            expect(temp).toHaveAttribute('aria-invalid', 'true');
            expect(mutateAsync).not.toHaveBeenCalled();
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'renders no form while the settings are not available, then the stored values (HOS-3033)',
        async () => {
            // A query that is pending but not (yet) flagged as loading: the form must
            // not be built from defaults that look like stored data.
            state.settings = undefined;
            const { rerender } = renderWithProviders(<Page />);
            expect(screen.queryAllByLabelText('Temperature')).toHaveLength(0);
            expect(screen.queryAllByText('Stub (test) (prueba)')).toHaveLength(0);

            state.settings = buildSettings();
            rerender(<Page />);
            await screen.findAllByLabelText('Temperature');
            expect(screen.getAllByText(/gpt-6-luna/).length).toBeGreaterThanOrEqual(
                ALL_FEATURES.length
            );
            for (const sw of screen.getAllByRole('switch')) {
                expect(sw).toHaveAttribute('aria-checked', 'true');
            }
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'treats clearing a stored numeric param as a change and saves it absent (HOS-3033)',
        async () => {
            const s = buildSettings();
            (s.value.features as Record<string, unknown>).chat = feature({
                params: { reasoningEffort: 'none', temperature: 0.5 }
            });
            state.settings = s;
            mutateAsync.mockResolvedValue(s);
            renderWithProviders(<Page />);
            const temps = (await screen.findAllByLabelText('Temperature')) as HTMLInputElement[];
            const chatTemp = temps.find((el) => el.value === '0.5') as HTMLInputElement;
            expect(chatTemp).toBeDefined();
            const save = screen.getByRole('button', { name: /Guardar cambios/ });
            expect(save).toBeDisabled();

            fireEvent.change(chatTemp, { target: { value: '' } });
            await waitFor(() => expect(save).toBeEnabled());

            fireEvent.submit(chatTemp.closest('form') as HTMLFormElement);
            await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
            const sent = JSON.parse(JSON.stringify(mutateAsync.mock.calls[0]?.[0]));
            expect(sent.features.chat.params).toEqual({ reasoningEffort: 'none' });
            expect('temperature' in sent.features.chat.params).toBe(false);
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'resetting a stored reasoning effort to the provider default enables save and sends it absent (HOS-3033)',
        async () => {
            const s = buildSettings();
            (s.value.features as Record<string, unknown>).chat = feature({
                params: { reasoningEffort: 'low' }
            });
            state.settings = s;
            mutateAsync.mockResolvedValue(s);
            renderWithProviders(<Page />);
            const trigger = (await screen.findAllByRole('combobox')).find(
                (el) => el.id === 'reasoning-chat'
            ) as HTMLElement;
            const native = trigger.parentElement?.querySelector('select') as HTMLSelectElement;
            const save = screen.getByRole('button', { name: /Guardar cambios/ });
            expect(save).toBeDisabled();

            fireEvent.change(native, { target: { value: 'provider-default' } });
            await waitFor(() => expect(save).toBeEnabled());

            fireEvent.submit(save.closest('form') as HTMLFormElement);
            await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
            const sent = JSON.parse(JSON.stringify(mutateAsync.mock.calls[0]?.[0]));
            expect(sent.features.chat.params).toEqual({});
        },
        HEAVY_PAGE_TIMEOUT_MS
    );

    it(
        'keeps the form mounted when a background refetch fails after the data loaded (HOS-3033)',
        async () => {
            // Every feature card carries a `temp-<feature>` field. A label-text query over
            // that DOM (`findAllByLabelText`, re-run on each mutation) cost ~1.7s here and
            // scaled with CPU load, so CI shards timed out. A plain id selector is cheap.
            const { container, rerender } = renderWithProviders(<Page />);
            const temperatureField = () =>
                container.querySelector<HTMLInputElement>('input[id^="temp-"]');
            await waitFor(() => expect(temperatureField()).not.toBeNull());
            const temp = temperatureField() as HTMLInputElement;
            fireEvent.change(temp, { target: { value: '1.5' } });
            expect(temperatureField()?.value).toBe('1.5');

            state.error = new Error('transient 503');
            rerender(<Page />);

            // Same node, same edit: the form was not unmounted and rebuilt.
            const after = temperatureField() as HTMLInputElement;
            expect(after).toBe(temp);
            expect(after.value).toBe('1.5');
        },
        HEAVY_PAGE_TIMEOUT_MS
    );
});
