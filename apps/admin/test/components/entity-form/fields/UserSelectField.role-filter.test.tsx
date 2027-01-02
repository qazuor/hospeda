/**
 * HOS-3896 (AC-F1-3.7): the owner picker filters by role and can show everyone.
 */

import esEntities from '@repo/i18n/locales/es/admin-entities.json';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type { FieldConfig } from '@/components/entity-form/types/field-config.types';
import { UserSelectField } from '../../../../src/components/entity-form/fields/entity-selects/UserSelectField';

// `t` and `addToast` keep their identity between renders, as the real ones do.
const { fetchApi, translations, toast } = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    translations: {
        t: (key: string) => key,
        tPlural: (key: string, count: number) => `${key}:${count}`
    },
    toast: { addToast: vi.fn() }
}));

vi.mock('@repo/i18n', () => ({
    useTranslations: () => translations
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => toast }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));

const HOST = { id: 'host-1', label: 'Ana Host', slug: 'ana' };
const TOURIST = { id: 'tourist-1', label: 'Ana Turista', slug: 'ana-t' };
const options = (items: readonly object[]) => ({ data: { data: { items } } });

const buildConfig = (typeConfig: Record<string, unknown>): FieldConfig =>
    ({
        id: 'ownerId',
        type: FieldTypeEnum.USER_SELECT,
        label: 'Owner',
        required: true,
        modes: ['edit'],
        typeConfig
    }) as unknown as FieldConfig;

const FILTERED = { roleFilter: ['HOST'], allowShowAll: true };
const showAll = () => screen.getByRole('switch', { name: /selects\.owner\.showAll/ });
const openList = () => fireEvent.click(screen.getByRole('combobox', { name: 'Owner' }));
const type = (value: string) =>
    fireEvent.change(screen.getByPlaceholderText('ui.entitySelect.searchPlaceholder'), {
        target: { value }
    });
const paths = (): string[] => fetchApi.mock.calls.map(([input]) => input.path as string);

describe('UserSelectField role filter (HOS-3896)', () => {
    beforeEach(() => {
        fetchApi.mockReset();
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            if (path.endsWith('/batch')) {
                return { data: { data: [{ id: 'owner-9', displayName: 'Dueño Actual' }] } };
            }
            return options(path.includes('roles=HOST') ? [HOST] : [HOST, TOURIST]);
        });
    });

    it('shows the email under the name, so two people called the same can be told apart', async () => {
        fetchApi.mockImplementation(async () =>
            options([
                { ...HOST, context: 'ana@example.test' },
                { ...TOURIST, label: HOST.label, context: 'otra-ana@example.test' }
            ])
        );
        render(
            <UserSelectField
                config={buildConfig({})}
                onChange={vi.fn()}
            />
        );
        openList();

        expect(await screen.findByText('ana@example.test')).toBeInTheDocument();
        expect(screen.getByText('otra-ana@example.test')).toBeInTheDocument();
    });

    it('sends the role on the initial load and on the search, never when loading by id', async () => {
        render(
            <UserSelectField
                config={buildConfig({ roleFilter: ['HOST', 'VENUE_OWNER'] })}
                value="owner-9"
                onChange={vi.fn()}
            />
        );
        openList();
        type('ana');

        await waitFor(() => expect(paths().some((path) => path.includes('q=ana'))).toBe(true));
        const lists = paths().filter((path) => path.includes('/options'));
        expect(lists.length).toBeGreaterThanOrEqual(2);
        for (const path of lists) expect(path).toContain('&roles=HOST,VENUE_OWNER');
        const batch = fetchApi.mock.calls.find(([input]) => input.path.endsWith('/batch'));
        expect(JSON.stringify(batch)).not.toContain('HOST');
    });

    it('sends no role and offers no switch when the field declares no filter', async () => {
        render(
            <UserSelectField
                config={buildConfig({ allowShowAll: true })}
                onChange={vi.fn()}
            />
        );
        openList();

        await screen.findByText('Ana Turista');
        expect(paths().every((path) => !path.includes('roles='))).toBe(true);
        expect(screen.queryByRole('switch')).toBeNull();
    });

    it('starts filtered; the switch searches the typed text again among everyone', async () => {
        render(
            <UserSelectField
                config={buildConfig(FILTERED)}
                onChange={vi.fn()}
            />
        );
        openList();
        expect(showAll()).toHaveAttribute('aria-checked', 'false');
        type('ana');
        await waitFor(() =>
            expect(paths()).toContain('/api/v1/admin/users/options?q=ana&limit=20&roles=HOST')
        );
        await screen.findByText('Ana Host');
        expect(screen.queryByText('Ana Turista')).toBeNull();

        fireEvent.click(showAll());

        expect(await screen.findByText('Ana Turista')).toBeInTheDocument();
        expect(paths()).toContain('/api/v1/admin/users/options?q=ana&limit=20');
        expect(paths()).toContain('/api/v1/admin/users/options?limit=10');
    });

    it('ignores answers of the filtered source that arrive after the switch', async () => {
        const late: Array<() => void> = [];
        fetchApi.mockImplementation(({ path }: { path: string }) => {
            if (!path.includes('roles=HOST')) return Promise.resolve(options([TOURIST]));
            return new Promise((resolve) => late.push(() => resolve(options([HOST]))));
        });
        render(
            <UserSelectField
                config={buildConfig(FILTERED)}
                onChange={vi.fn()}
            />
        );
        openList();
        type('ana');
        await waitFor(() => expect(late).toHaveLength(2));

        fireEvent.click(showAll());
        await screen.findByText('Ana Turista');
        await act(async () => {
            for (const answer of late) answer();
        });

        expect(screen.getByText('Ana Turista')).toBeInTheDocument();
        expect(screen.queryByText('Ana Host')).toBeNull();
        type('');
        await waitFor(() => expect(screen.getByText('Ana Turista')).toBeInTheDocument());
        expect(screen.queryByText('Ana Host')).toBeNull();
    });

    it('keeps the chosen owner, by name, across the switch', async () => {
        const onChange = vi.fn();
        render(
            <UserSelectField
                config={buildConfig(FILTERED)}
                value="owner-9"
                onChange={onChange}
            />
        );
        const trigger = screen.getByRole('combobox', { name: 'Owner' });
        await waitFor(() => expect(trigger).toHaveTextContent('Dueño Actual'));
        openList();

        fireEvent.click(showAll());
        await screen.findByText('Ana Turista');

        expect(trigger).toHaveTextContent('Dueño Actual');
        expect(onChange).not.toHaveBeenCalled();
        expect(paths().filter((path) => path.endsWith('/batch'))).toHaveLength(1);
    });

    it('explains the filter when it leaves nobody, and only then', async () => {
        fetchApi.mockResolvedValue(options([]));
        render(
            <UserSelectField
                config={buildConfig(FILTERED)}
                onChange={vi.fn()}
            />
        );
        openList();
        type('nadie');
        const hint = 'admin-entities.selects.owner.noResultsFiltered';

        expect((await screen.findAllByText(hint)).length).toBeGreaterThan(0);
        fireEvent.click(showAll());
        expect(
            (await screen.findAllByText('ui.entitySelect.noResultsFound')).length
        ).toBeGreaterThan(0);
        expect(screen.queryByText(hint)).toBeNull();
        expect(esEntities.selects.owner.noResultsFiltered).toBe(
            'No hay dueños con ese nombre. Probá con "Mostrar todos los usuarios".'
        );
    });
});
