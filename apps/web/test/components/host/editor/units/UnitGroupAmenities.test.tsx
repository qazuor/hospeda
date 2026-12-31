/**
 * @file UnitGroupAmenities.test.tsx
 * @description The amenities of a unit group inside its form (HOS-55, U7.7), over the real
 * requests: only `fetch` and the navigation are replaced.
 */

import {
    type OwnerUnitGroup,
    OwnerUnitGroupSchema,
    UnitGroupCreateHttpBodySchema,
    UnitGroupPatchHttpBodySchema
} from '@repo/schemas';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    UnitGroupForm,
    type UnitGroupFormProps
} from '@/components/host/editor/units/UnitGroupForm.client';

const { hardNavigate } = vi.hoisted(() => ({ hardNavigate: vi.fn() }));
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate }));
vi.mock('@/lib/catalog-names', () => ({
    translateAmenityName: ({ name }: { readonly name: string }) =>
        ({ wifi: 'WiFi', pool: 'Pileta', grill: 'Parrilla', tv: 'Televisor' })[name] ?? name
}));

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [LISTING, GROUP] = [id(900), id(1)];
const [WIFI, POOL, GRILL, TV] = [id(71), id(72), id(73), id(74)] as const;
const AMENITIES = [
    { id: WIFI, slug: 'wifi', category: 'OUTDOORS' },
    { id: POOL, slug: 'pool', category: 'OUTDOORS' },
    { id: GRILL, slug: 'grill', category: 'OUTDOORS' },
    { id: TV, slug: 'tv', category: 'OUTDOORS' }
];
const PATH = `/api/v1/protected/accommodations/${LISTING}`;
const UPDATE = `PATCH /unit-groups/${GROUP}`;
const CREATE = 'POST /unit-groups';
const READ_LISTING = 'GET ';

const saved = (changes: Partial<OwnerUnitGroup> = {}) => ({
    ...OwnerUnitGroupSchema.parse({
        id: GROUP,
        name: 'Coral',
        description: null,
        saleMode: 'UNIT',
        bathroomKind: 'PRIVATE',
        price: null,
        currency: 'ARS',
        capacity: 4,
        bedrooms: 2,
        bathrooms: 1,
        beds: [],
        areaM2: null,
        sortOrder: 0,
        version: 3,
        amenityIds: [GRILL],
        ...changes
    }),
    units: []
});

const fetchMock = vi.fn();
let answers: Record<string, () => Response>;
const ok = (data: unknown) => () => Response.json({ success: true, data });
const refused = () =>
    Response.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'raw english' } },
        { status: 400 }
    );
const sent = (key: string): Record<string, unknown>[] =>
    fetchMock.mock.calls
        .filter(([url, init]) => `${init?.method ?? 'GET'} ${String(url).split(PATH)[1]}` === key)
        .map(([, init]) => JSON.parse(String(init?.body ?? 'null')));

beforeEach(() => {
    answers = { [`GET /unit-groups/${GROUP}/media`]: ok({ media: [], maxPhotos: 5 }) };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
        (
            answers[`${init?.method ?? 'GET'} ${String(url).split(PATH)[1]}`] ??
            (() => new Response(null, { status: 404 }))
        )()
    );
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

const renderForm = (props: Partial<UnitGroupFormProps> = {}) =>
    render(
        <UnitGroupForm
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            group={saved()}
            publicationStatus="PUBLISHED"
            knownGroupIds={[GROUP]}
            currency={'ARS' as UnitGroupFormProps['currency']}
            amenities={AMENITIES}
            sharedAmenityIds={[WIFI, POOL]}
            {...props}
        />
    );
const tile = (name: RegExp) => screen.getByRole('button', { name });
const toggle = (name: RegExp) => userEvent.click(tile(name));
const save = () => userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

describe('the amenities of a group (AC-3.7)', () => {
    it('shows the ones of everyone marked, and does not let change them', async () => {
        renderForm();

        for (const name of [/^WiFi Ya está para todos$/, /^Pileta Ya está para todos$/]) {
            expect(tile(name)).toBeDisabled();
            expect(tile(name)).toHaveAttribute('aria-pressed', 'true');
        }
        expect(tile(/^Parrilla$/)).toHaveAttribute('aria-pressed', 'true');
        expect(tile(/^Televisor$/)).toHaveAttribute('aria-pressed', 'false');
        expect(screen.queryByRole('button', { name: /detalles/i })).toBeNull();
        expect(
            screen.getByText(
                'Marcá solo lo propio. La pileta, el WiFi y lo que es de todos ya está en Servicios y comodidades.'
            )
        ).toBeInTheDocument();
    });

    it('sends only the own ones, with the version', async () => {
        answers[UPDATE] = ok(saved({ amenityIds: [GRILL, TV], version: 4 }));
        renderForm();
        await toggle(/^Televisor$/);
        await save();

        await waitFor(() =>
            expect(sent(UPDATE)).toEqual([{ amenityIds: [GRILL, TV], version: 3 }])
        );
        expect(UnitGroupPatchHttpBodySchema.safeParse(sent(UPDATE)[0]).success).toBe(true);
        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()
        );
    });

    it('does not send them when another field changes', async () => {
        answers[UPDATE] = ok(saved({ capacity: 5, version: 4 }));
        renderForm();
        const capacity = screen.getByRole('textbox', { name: /Personas, máximo/ });
        await userEvent.clear(capacity);
        await userEvent.type(capacity, '5');
        await save();

        await waitFor(() => expect(sent(UPDATE)).toEqual([{ capacity: 5, version: 3 }]));
    });

    it('has nothing to save after marking one and taking it out', async () => {
        renderForm();
        await toggle(/^Televisor$/);
        expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeInTheDocument();
        await toggle(/^Televisor$/);
        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()
        );
    });

    it('goes with a new group too', async () => {
        answers[CREATE] = ok(saved({ id: id(2) }));
        renderForm({ group: null });
        await userEvent.type(screen.getByRole('textbox', { name: /^Nombre/ }), 'Coral');
        await toggle(/^Televisor$/);
        await save();

        await waitFor(() => expect(sent(CREATE)).toHaveLength(1));
        expect(sent(CREATE)[0]).toMatchObject({ amenityIds: [TV] });
        expect(UnitGroupCreateHttpBodySchema.safeParse(sent(CREATE)[0]).success).toBe(true);
    });
});

describe('one of the group that is of everyone now', () => {
    const NOTICE = /^Ya está para todos: Parrilla\./;

    it('is not taken out in silence', () => {
        renderForm({ sharedAmenityIds: [WIFI, GRILL] });

        expect(screen.getByText(NOTICE)).toBeInTheDocument();
        expect(tile(/^Parrilla Ya está para todos$/)).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
    });

    it('names two of them in plural', () => {
        renderForm({
            group: saved({ amenityIds: [GRILL, TV] }),
            sharedAmenityIds: [WIFI, GRILL, TV]
        });
        expect(
            screen.getByText(/^Ya están para todos: Parrilla y Televisor\. .*dejan de figurar/)
        ).toBeInTheDocument();
    });

    it('is found when the server refuses it, and the next save goes without it', async () => {
        answers[UPDATE] = refused;
        answers[READ_LISTING] = ok({
            id: LISTING,
            name: 'Las Marías',
            amenities: [{ amenityId: GRILL }]
        });
        renderForm({ sharedAmenityIds: [] });
        expect(screen.queryByText(NOTICE)).toBeNull();
        await toggle(/^Televisor$/);
        await save();

        expect(
            await screen.findByText(
                'Alguna comodidad ya está para todos. Mirá el aviso en Comodidades y guardá otra vez.'
            )
        ).toBeInTheDocument();
        expect(screen.getByText(NOTICE)).toBeInTheDocument();
        expect(tile(/^Televisor$/)).toHaveAttribute('aria-pressed', 'true');

        answers[UPDATE] = ok(saved({ amenityIds: [TV], version: 4 }));
        await save();
        await waitFor(() => expect(sent(UPDATE)[1]).toEqual({ amenityIds: [TV], version: 3 }));
    });
});

it('says that the catalog could not be read', () => {
    renderForm({ amenities: [] });
    expect(screen.getByText(/^No pudimos cargar las comodidades\./)).toBeInTheDocument();
});
