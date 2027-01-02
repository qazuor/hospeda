/**
 * @file selectors-never-ids.test.tsx
 * @description Shared selectors never offer an id as a text, and read mode tells empty, gone
 * and unreadable apart (HOS-4594: F14, F15).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityViewSection } from '@/components/entity-form/EntityViewSection';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { createOptionsSelectUtils } from '@/components/entity-form/fields/entity-selects/utils/create-select-utils';
import { loadUsersByIds } from '@/components/entity-form/fields/entity-selects/utils/user-api.utils';
import { EntitySelectViewField } from '@/components/entity-form/views/EntitySelectViewField';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const ID = '66666666-6666-4666-8666-666666666666';
const utils = createOptionsSelectUtils({
    optionsEndpoint: '/x/options',
    baseEndpoint: '/x',
    entityName: 'x'
});

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe('option texts (F14)', () => {
    it('says an entity has no name', async () => {
        vi.mocked(fetchApi).mockResolvedValue({ data: { data: { id: ID } }, status: 200 } as never);
        expect((await utils.loadByIds([ID]))[0]?.label).toBe('Sin nombre');
    });

    it('says a person has no name', async () => {
        vi.mocked(fetchApi).mockResolvedValue({
            data: { data: [{ id: ID }] },
            status: 200
        } as never);
        expect((await loadUsersByIds([ID]))[0]?.label).toBe('Persona sin nombre');
    });

    it('leaves a 404 out and throws any other failure', async () => {
        vi.mocked(fetchApi).mockRejectedValue(new ApiError('gone', { status: 404 }));
        await expect(utils.loadByIds([ID])).resolves.toEqual([]);
        vi.mocked(fetchApi).mockRejectedValue(new ApiError('down', { status: 500 }));
        await expect(utils.loadByIds([ID])).rejects.toMatchObject({ status: 500 });
        await expect(loadUsersByIds([ID])).rejects.toMatchObject({ status: 500 });
    });
});

describe('EntitySelectViewField (F15)', () => {
    const config = {
        id: 'ownerId',
        type: FieldTypeEnum.ENTITY_SELECT,
        label: 'Owner',
        typeConfig: {}
    } as never;

    it.each([
        [{}, 'Sin selección'],
        [{ value: ID }, /no encontramos/],
        [{ value: ID, loadFailed: true }, 'No pudimos cargar el nombre de lo elegido.']
    ])('tells %o apart', (props, shown) => {
        render(
            <EntitySelectViewField
                config={config}
                {...props}
            />
        );
        expect(screen.getByText(shown)).toBeInTheDocument();
        expect(screen.queryByText(new RegExp(ID))).not.toBeInTheDocument();
    });

    it('reads the selection again when the section is asked to retry', async () => {
        const loadByIdsFn = vi
            .fn()
            .mockRejectedValueOnce(new Error('down'))
            .mockResolvedValue([{ value: ID, label: 'Ana' }]);
        const section = {
            id: 'basic',
            title: 'Basic',
            modes: ['view'],
            fields: [{ ...(config as object), modes: ['view'], typeConfig: { loadByIdsFn } }]
        } as never;
        const values = { ownerId: ID };
        const permissions: never[] = [];
        render(
            <EntityViewSection
                config={section}
                values={values}
                userPermissions={permissions}
            />
        );

        fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));

        expect(await screen.findByText('Ana')).toBeInTheDocument();
        expect(loadByIdsFn).toHaveBeenCalledTimes(2);
    });
});
