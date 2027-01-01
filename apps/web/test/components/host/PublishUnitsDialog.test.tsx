/**
 * The dialog that publishes a complex with its units (HOS-55), over the real requests: only `fetch`
 * and the reload are replaced.
 */

import { LimitKeyEnum, type OwnerUnit, OwnerUnitsSchema } from '@repo/schemas';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublishUnitsDialog } from '@/components/host/publish-units/PublishUnitsDialog.client';
import {
    fail,
    id,
    LIST,
    LISTING,
    offline,
    ok,
    READ_LISTING,
    startApi,
    unit
} from './editor/units/unit-rows-fixture';

const PUBLISH = 'POST /publish';
const UNLIMITED = 2_147_483_647;
const draft = (n: number, changes: Partial<OwnerUnit> = {}): OwnerUnit =>
    unit(n, { status: 'DRAFT', ...changes });
const drafts = (count: number): OwnerUnit[] =>
    Array.from({ length: count }, (_, index) => draft(index + 1));

/** `GET /units` with one ready group, and another one that lacks a price when asked. */
function listing({
    units,
    max = 8,
    published = 0,
    pending = []
}: {
    readonly units: readonly OwnerUnit[];
    readonly max?: number | null;
    readonly published?: number;
    readonly pending?: readonly OwnerUnit[];
}) {
    const group = (n: number, name: string, members: readonly OwnerUnit[], missing: string[]) => ({
        id: id(n),
        name,
        description: null,
        saleMode: 'UNIT',
        bathroomKind: 'PRIVATE',
        price: 70_000,
        currency: 'ARS',
        capacity: 4,
        bedrooms: 2,
        bathrooms: 1,
        beds: [],
        areaM2: null,
        sortOrder: n,
        version: 3,
        amenityIds: [],
        units: members,
        coverUrl: null,
        missing
    });
    return ok(
        OwnerUnitsSchema.parse({
            unitNoun: 'CABIN',
            plannedUnitCount: null,
            groups: [
                ...(units.length > 0 ? [group(1, 'Coral', units, [])] : []),
                ...(pending.length > 0 ? [group(2, 'Ceibo', pending, ['price', 'photo'])] : [])
            ],
            usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published, max }
        })
    );
}
const status = (publicationStatus: string) => ok({ id: LISTING, publicationStatus });
const refuse = (code: number, body: Record<string, unknown>) => () =>
    Response.json({ success: false, error: body }, { status: code });
const limit = (maxAllowed: number, currentCount = 0) =>
    fail(403, 'LIMIT_REACHED', {
        limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS,
        currentCount,
        maxAllowed
    });

let api: ReturnType<typeof startApi>;
const onPublished = vi.fn();
const onClose = vi.fn();

function open({
    publicationStatus = 'DRAFT',
    startsTrial = false,
    onDuplicateLocation
}: {
    readonly publicationStatus?: string;
    readonly startsTrial?: boolean;
    readonly onDuplicateLocation?: () => void;
} = {}) {
    render(
        <PublishUnitsDialog
            locale="es"
            accommodationId={LISTING}
            unitListing={{
                family: 'COMPLEX',
                words: { noun: 'cabaña', nouns: 'cabañas', gender: 'feminine' },
                publicationStatus
            }}
            startsTrial={startsTrial}
            title="¿Publicar esta ficha?"
            notes={['Va a aparecer en el sitio.']}
            confirmLabel="Sí, publicar"
            cancelLabel="Cancelar"
            onPublished={onPublished}
            onClose={onClose}
            onDuplicateLocation={onDuplicateLocation}
        />
    );
}
const box = (name: RegExp | string) => screen.findByRole<HTMLInputElement>('checkbox', { name });
const marked = () =>
    screen
        .getAllByRole<HTMLInputElement>('checkbox')
        .filter(({ checked }) => checked)
        .map((input) => input.closest('label')?.textContent);
const confirm = () => userEvent.click(screen.getByRole('button', { name: 'Sí, publicar' }));
const ids = (...units: number[]) => ({ unitIds: units.map((n) => id(10 + n)) });

beforeEach(() => {
    api = startApi();
    api.answers[READ_LISTING] = status('DRAFT');
    onPublished.mockReset();
    onClose.mockReset();
});
afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

describe('PublishUnitsDialog: choosing', () => {
    it('marks every ready unit when they all fit, and sends exactly those', async () => {
        api.answers[LIST] = listing({ units: drafts(3) });
        api.answers[PUBLISH] = status('PUBLISHED');
        open();
        await box('Coral 1');
        expect(marked()).toEqual(['Coral 1', 'Coral 2', 'Coral 3']);
        expect(screen.queryByTestId('publish-units-counter')).toBeNull();

        await userEvent.click(await box('Coral 2'));
        await confirm();

        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(api.sent(PUBLISH)).toEqual([ids(1, 3)]);
    });

    it('lets choose two of five with a counter that never goes over (AC-4.3)', async () => {
        api.answers[LIST] = listing({ units: drafts(5), max: 2 });
        api.answers[PUBLISH] = status('PUBLISHED');
        open();
        await box('Coral 1');
        const counter = screen.getByTestId('publish-units-counter');
        expect(counter).toHaveTextContent('Elegiste 2 de 2');
        expect(counter).toHaveAttribute('aria-live', 'polite');
        expect(screen.getByText(/Tu plan publica 2 cabañas/)).toBeInTheDocument();
        expect(await box('Coral 5')).toBeDisabled();

        await userEvent.click(await box('Coral 1'));
        expect(counter).toHaveTextContent('Elegiste 1 de 2');
        await userEvent.click(await box('Coral 5'));
        expect(await box('Coral 3')).toBeDisabled();
        await confirm();

        await waitFor(() => expect(onPublished).toHaveBeenCalled());
        expect(api.sent(PUBLISH)).toEqual([ids(2, 5)]);
    });

    it('proposes the units published before when it is published again (AC-4.12)', async () => {
        const units = [draft(1), unit(2), draft(3), unit(4)];
        api.answers[LIST] = listing({ units });
        api.answers[PUBLISH] = status('PUBLISHED');
        open({ publicationStatus: 'UNPUBLISHED_BY_BILLING' });
        await box('Coral 1');
        expect(marked()).toEqual(['Coral 2', 'Coral 4']);
        expect(screen.getByText(/Marcamos las que ya habías publicado/)).toBeInTheDocument();
        await confirm();
        await waitFor(() => expect(api.sent(PUBLISH)).toEqual([ids(2, 4)]));
    });

    it('takes from the plan what the other listings use', async () => {
        api.answers[LIST] = listing({ units: drafts(4), max: 5, published: 3 });
        open();
        await box('Coral 1');
        expect(marked()).toEqual(['Coral 1', 'Coral 2']);
        expect(screen.getByText(/publica 5 en total y ya usaste 3/)).toBeInTheDocument();
    });

    it('does not count against this listing the places it already uses', async () => {
        const inRepair = { outOfService: true };
        const units = [unit(1, inRepair), unit(2, inRepair), draft(3), draft(4)];
        api.answers[LIST] = listing({ units, max: 3, published: 2 });
        api.answers[PUBLISH] = status('PUBLISHED');
        open({ publicationStatus: 'UNPUBLISHED_BY_BILLING' });
        await userEvent.click(await box('Coral 3'));
        expect(screen.getByTestId('publish-units-counter')).toHaveTextContent('Elegiste 3 de 3');
        await confirm();
        await waitFor(() => expect(api.sent(PUBLISH)).toEqual([ids(1, 2, 3)]));
    });

    it.each([
        ['no maximum', { max: UNLIMITED }, false],
        ['the publication that starts the trial', { max: 1 }, true],
        ['a 0 that may be a failed read of the plan', { max: 0 }, false]
    ])('shows no number with %s', async (_case, plan, startsTrial) => {
        api.answers[LIST] = listing({ units: drafts(3), ...plan });
        open({ startsTrial });
        await box('Coral 1');
        expect(marked()).toHaveLength(3);
        expect(screen.queryByTestId('publish-units-counter')).toBeNull();
        expect(screen.getByRole('dialog').textContent).not.toMatch(/2147483647|\b0\b/);
    });

    it('leaves unmarked the units a smaller plan stored', async () => {
        api.answers[LIST] = listing({ units: [draft(1), draft(2, { status: 'STORED' })] });
        open();
        await box('Coral 1');
        expect(marked()).toEqual(['Coral 1']);
    });

    it('tells what is missing and leads to the units when none is ready', async () => {
        api.answers[LIST] = listing({ units: [], pending: [draft(1)] });
        open();
        const dialog = await screen.findByRole('dialog', { name: 'Todavía no podés publicar' });
        expect(dialog).toHaveTextContent('Necesitás al menos una cabaña');
        expect(dialog).toHaveTextContent(/Ceibo: .*(precio|foto)/i);
        expect(within(dialog).getByRole('link', { name: 'Completar datos' })).toHaveAttribute(
            'href',
            `/es/mi-cuenta/propiedades/${LISTING}/editar/unidades/`
        );
        expect(screen.queryByRole('button', { name: 'Sí, publicar' })).toBeNull();
    });

    it('sends nothing without a unit, or with every one in repair', async () => {
        api.answers[LIST] = listing({ units: [draft(1), draft(2, { outOfService: true })] });
        open();
        await userEvent.click(await box('Coral 1'));
        await confirm();
        expect(await screen.findByText('Elegí al menos una que no esté en arreglo.')).toBeVisible();
        await userEvent.click(await box(/Coral 2/));
        await confirm();
        expect(await screen.findByText('Elegí al menos una.')).toBeVisible();
        expect(api.sent(PUBLISH)).toEqual([]);
    });
});

describe('PublishUnitsDialog: nothing the owner did not see', () => {
    it('shows what changed since it opened and asks again', async () => {
        api.answers[LIST] = listing({ units: drafts(3) });
        api.answers[PUBLISH] = status('PUBLISHED');
        open();
        await box('Coral 1');
        api.answers[LIST] = listing({ units: [draft(1), draft(3), draft(4)], max: 2 });
        await confirm();
        expect(await screen.findByText(/cambiaron mientras elegías/)).toBeVisible();
        expect(api.sent(PUBLISH)).toEqual([]);
        expect(marked()).toEqual(['Coral 1', 'Coral 3']);

        await confirm();
        await waitFor(() => expect(api.sent(PUBLISH)).toEqual([ids(1, 3)]));
    });

    it('says it marked what was published before only when it did', async () => {
        api.answers[LIST] = listing({ units: drafts(2) });
        open();
        await box('Coral 1');
        api.answers[LIST] = listing({ units: [draft(1), unit(2), unit(3)], published: 2 });
        await confirm();
        expect(await screen.findByText(/cambiaron mientras elegías/)).toBeVisible();
        expect(marked()).toEqual(['Coral 1', 'Coral 2']);
        expect(screen.queryByText(/Marcamos las que ya habías publicado/)).toBeNull();
    });

    it('sends nothing when the units cannot be read again', async () => {
        api.answers[LIST] = listing({ units: drafts(2) });
        open();
        await box('Coral 1');
        api.answers[LIST] = offline;
        await confirm();
        expect(await screen.findByText(/No pudimos revisar la lista/)).toBeVisible();
        expect(api.sent(PUBLISH)).toEqual([]);
    });

    it('sends one request on a double tap and cannot be closed meanwhile', async () => {
        let answer: (response: Response) => void = () => {};
        api.answers[LIST] = listing({ units: drafts(2) });
        api.answers[PUBLISH] = () =>
            new Promise<Response>((resolve) => {
                answer = resolve;
            });
        open();
        await box('Coral 1');
        const button = screen.getByRole('button', { name: 'Sí, publicar' });
        button.click();
        button.click();
        await waitFor(() => expect(api.sent(PUBLISH)).toHaveLength(1));
        await userEvent.keyboard('{Escape}');
        await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(onClose).not.toHaveBeenCalled();
        answer(status('PUBLISHED')());
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(api.sent(PUBLISH)).toHaveLength(1);
    });

    it('offers to read again when the first read fails', async () => {
        api.answers[LIST] = offline;
        open();
        expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos leer la lista');
        api.answers[LIST] = listing({ units: drafts(1) });
        await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(await box('Coral 1')).toBeChecked();
    });
});

describe('PublishUnitsDialog: refusals', () => {
    async function refusedWith(answer: () => Response, units = drafts(3)) {
        api.answers[LIST] = listing({ units, max: null });
        api.answers[PUBLISH] = answer;
        open();
        await box('Coral 1');
        await confirm();
        await waitFor(() => expect(api.sent(PUBLISH)).toHaveLength(1));
    }

    it('lets choose what fits after a LIMIT_REACHED, with the numbers of the server', async () => {
        await refusedWith(limit(3, 1));
        expect(await screen.findByText(/no entra todo en tu plan/)).toBeVisible();
        expect(marked()).toEqual(['Coral 1', 'Coral 2']);
        expect(screen.getByText(/publica 3 en total y ya usaste 1/)).toBeInTheDocument();
        expect(onPublished).not.toHaveBeenCalled();

        api.answers[PUBLISH] = status('PUBLISHED');
        await confirm();
        await waitFor(() => expect(onPublished).toHaveBeenCalled());
        expect(api.sent(PUBLISH)[1]).toEqual(ids(1, 2));
    });

    it('says the plan is full when the other listings take it all', async () => {
        await refusedWith(limit(2, 2));
        const dialog = await screen.findByRole('dialog', { name: 'Llegaste al tope de tu plan' });
        expect(dialog).toHaveTextContent('Ya publicaste las 2 que incluye tu plan');
        expect(within(dialog).getByRole('link', { name: 'Ver planes' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Sí, publicar' })).toBeNull();
    });

    it('asks for a plan of complexes with a maximum of 0, never "you reached it" (AC-4.4)', async () => {
        await refusedWith(limit(0));
        const dialog = await screen.findByRole('dialog', { name: 'Te falta un plan' });
        expect(dialog).toHaveTextContent('necesitás un plan de complejos');
        expect(dialog).not.toHaveTextContent(/tope/);
        expect(within(dialog).getByRole('link', { name: 'Ver planes' })).toBeVisible();
    });

    it('offers the plans when the trial was used (AC-15.3), and keeps the focus inside', async () => {
        await refusedWith(refuse(403, { code: 'FORBIDDEN', message: 'subscription_required' }));
        const link = await screen.findByRole('link', { name: 'Ver planes' });
        const dialog = screen.getByRole('dialog');
        expect(dialog).toContainElement(link);
        await waitFor(() => expect(document.activeElement).not.toBe(document.body));
        expect(dialog.contains(document.activeElement)).toBe(true);
    });

    it('names the units that lack something and what each one lacks', async () => {
        await refusedWith(
            fail(422, 'UNIT_INCOMPLETE', { units: [{ id: id(12), missing: ['price'] }] })
        );
        expect(await screen.findByText(/faltan datos\. Coral 2: .*precio/i)).toBeVisible();
    });

    it('asks for one in service when they are all in repair', async () => {
        await refusedWith(fail(409, 'LAST_OPERATIVE_UNIT'));
        expect(await screen.findByText('Elegí al menos una que no esté en arreglo.')).toBeVisible();
    });

    it('leads to the units when the listing lacks a ready one', async () => {
        await refusedWith(
            refuse(400, {
                code: 'VALIDATION_ERROR',
                message: 'x',
                reason: 'PUBLISH_REQUIREMENTS_MISSING:readyUnit'
            })
        );
        expect(await screen.findByRole('link', { name: 'Completar datos' })).toHaveAttribute(
            'href',
            expect.stringContaining('/editar/unidades')
        );
    });

    it('hands the repeated address over to the button', async () => {
        const onDuplicateLocation = vi.fn();
        api.answers[LIST] = listing({ units: drafts(1) });
        api.answers[PUBLISH] = fail(409, 'ALREADY_EXISTS', undefined, 'DUPLICATE_LOCATION');
        open({ onDuplicateLocation });
        await box('Coral 1');
        await confirm();
        await waitFor(() => expect(onDuplicateLocation).toHaveBeenCalled());
    });
});

/** The route answers this for a listing that no longer waits to be published (`listing-access`). */
const noLongerPublishable = fail(404, 'NOT_FOUND');

describe('PublishUnitsDialog: a listing that is not what it was', () => {
    /** Publishes Coral 1 and Coral 2. Meanwhile, the units `live` were published. */
    async function publishWith({
        answer,
        now,
        live = []
    }: {
        readonly answer: () => Response;
        readonly now: () => Response;
        readonly live?: readonly number[];
    }) {
        api.answers[LIST] = listing({ units: drafts(3) });
        api.answers[PUBLISH] = () => {
            api.answers[LIST] = listing({
                units: [1, 2, 3].map((n) => (live.includes(n) ? unit(n) : draft(n))),
                published: live.length
            });
            api.answers[READ_LISTING] = now;
            return answer();
        };
        open();
        await userEvent.click(await box('Coral 3'));
        await confirm();
        await waitFor(() => expect(api.sent(PUBLISH)).toEqual([ids(1, 2)]));
    }
    const expectNoRetry = () => {
        expect(screen.queryByRole('button', { name: 'Sí, publicar' })).toBeNull();
        expect(screen.getByRole('dialog')).not.toHaveTextContent(
            /no publicamos nada|sin publicar/i
        );
        expect(onPublished).not.toHaveBeenCalled();
    };

    it.each([
        ['the 404 of the route', noLongerPublishable],
        ['the 409 of a race', fail(409, 'ALREADY_EXISTS')],
        ['a cut', offline],
        ['a 500', fail(500, 'INTERNAL_ERROR')]
    ])('ends well when the same units are published, after %s', async (_case, answer) => {
        await publishWith({ answer, now: status('PUBLISHED'), live: [1, 2] });
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(api.sent(PUBLISH)).toHaveLength(1);
    });

    it.each([
        ['the 404 of the route', noLongerPublishable, [1, 2, 3]],
        ['the 409 of a race', fail(409, 'ALREADY_EXISTS'), [1, 3]],
        ['a 500', fail(500, 'INTERNAL_ERROR'), [3]]
    ])('tells what is published when it is another choice, after %s', async (_c, answer, live) => {
        await publishWith({ answer, now: status('PUBLISHED'), live });
        const dialog = await screen.findByRole('dialog', { name: 'Tu ficha ya está publicada' });
        for (const n of live) expect(dialog).toHaveTextContent(`Coral ${n}`);
        expect(within(dialog).getByRole('link', { name: 'Ver las unidades' })).toHaveAttribute(
            'href',
            expect.stringContaining('/editar/unidades')
        );
        expectNoRetry();
    });

    it('takes no refusal for a success when the units cannot be read', async () => {
        await publishWith({ answer: noLongerPublishable, now: status('PUBLISHED'), live: [1, 2] });
        cleanup();
        onPublished.mockReset();
        api.answers[LIST] = listing({ units: drafts(2) });
        api.answers[READ_LISTING] = status('PUBLISHED');
        api.answers[PUBLISH] = () => {
            api.answers[LIST] = offline;
            return noLongerPublishable();
        };
        open();
        await box('Coral 1');
        await confirm();
        await screen.findByRole('dialog', { name: 'Tu ficha ya está publicada' });
        expectNoRetry();
    });

    it.each([
        ['moderated', status('MODERATED')],
        ['archived', status('ARCHIVED')],
        ['deleted', fail(404, 'NOT_FOUND')]
    ])('does not offer to try again when the listing was %s', async (_case, now) => {
        await publishWith({ answer: noLongerPublishable, now });
        expect(await screen.findByText(/Tu ficha cambió desde que abriste/)).toBeVisible();
        expectNoRetry();
    });

    it('tells that it was deleted before sending anything', async () => {
        api.answers[LIST] = listing({ units: drafts(1) });
        open();
        await box('Coral 1');
        api.answers[LIST] = fail(404, 'NOT_FOUND');
        await confirm();
        expect(await screen.findByText(/Tu ficha cambió desde que abriste/)).toBeVisible();
        expect(api.sent(PUBLISH)).toEqual([]);
    });

    it('goes back to the list when it was only a unit that is gone', async () => {
        await publishWith({ answer: fail(404, 'NOT_FOUND'), now: status('DRAFT') });
        expect(await screen.findByText(/cambiaron mientras elegías/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Sí, publicar' })).toBeEnabled();
    });

    it('notices, before sending, that another tab published another choice', async () => {
        api.answers[LIST] = listing({ units: drafts(2) });
        open();
        await box('Coral 1');
        api.answers[LIST] = listing({ units: [unit(1), draft(2)], published: 1 });
        api.answers[READ_LISTING] = status('PUBLISHED');
        await confirm();
        await screen.findByRole('dialog', { name: 'Tu ficha ya está publicada' });
        expect(api.sent(PUBLISH)).toEqual([]);
        expectNoRetry();
    });

    it('offers to try again after a 500 that published nothing', async () => {
        await publishWith({ answer: fail(500, 'INTERNAL_ERROR'), now: status('DRAFT') });
        expect(await screen.findByText(/Tu ficha sigue sin publicar/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Sí, publicar' })).toBeEnabled();
    });

    it('offers to look, not to try again, while the cut request may still arrive', async () => {
        await publishWith({ answer: offline, now: status('DRAFT') });
        await screen.findByRole('dialog', { name: 'No sabemos si se publicó' });
        expect(screen.queryByRole('button', { name: 'Sí, publicar' })).toBeNull();
        api.answers[READ_LISTING] = status('PUBLISHED');
        api.answers[LIST] = listing({ units: [unit(1), unit(2), draft(3)], published: 2 });
        await userEvent.click(screen.getByRole('button', { name: 'Revisar ahora' }));
        await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
        expect(api.sent(PUBLISH)).toHaveLength(1);
    });
});

describe('PublishUnitsDialog: no complete unit in service', () => {
    it.each([
        ['one', [draft(1, { outOfService: true })], /La única cabaña con todos los datos/],
        [
            'two',
            [draft(1, { outOfService: true }), draft(2, { outOfService: true })],
            /Todas las cabañas con los datos completos/
        ]
    ])('tells they are in repair and leads to the units (%s)', async (_case, units, reason) => {
        api.answers[LIST] = listing({ units });
        open();
        const dialog = await screen.findByRole('dialog', { name: 'Todavía no podés publicar' });
        expect(dialog).toHaveTextContent(reason);
        expect(within(dialog).getByRole('link', { name: 'Ver las unidades' })).toHaveAttribute(
            'href',
            expect.stringContaining('/editar/unidades')
        );
        expect(screen.queryByRole('checkbox')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Sí, publicar' })).toBeNull();
    });

    it('names both reasons when other groups lack something', async () => {
        api.answers[LIST] = listing({
            units: [draft(1, { outOfService: true })],
            pending: [draft(2)]
        });
        open();
        const dialog = await screen.findByRole('dialog', { name: 'Todavía no podés publicar' });
        expect(dialog).toHaveTextContent(/está en arreglo.*les faltan datos.*Ceibo:/);
    });
});
