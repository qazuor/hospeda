/** The two unit notices of complexes and hotels, through their renderers (HOS-4114). */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OUTBOX_LAST_ERROR_MARKERS } from '../../src/services/outbox/email-outbox-delivery.service.js';
import { OutboxMailObsoleteError } from '../../src/services/outbox/email-outbox-suppression.js';
import {
    createUnitDowngradeRenderers,
    type PendingUnitChoiceReader,
    type UnitNoticeNamesReader
} from '../../src/services/outbox/unit-downgrade-renderers.js';
import { createVerticalListingRenderers } from '../../src/services/outbox/vertical-listing-renderers.js';
import { harness, row, run } from '../services/outbox/outbox-batch.harness.js';

const CABIN = { singular: 'cabaña', plural: 'cabañas' };
const APARTMENT = { singular: 'departamento', plural: 'departamentos' };
const ids = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);

type Names = Awaited<ReturnType<UnitNoticeNamesReader>>;
const namesOf = (
    units: readonly string[],
    listings = ['A'],
    noun = CABIN,
    outOfService: readonly string[] = []
): Names => ({
    listings: new Map(listings.map((id) => [id, { name: `Complejo ${id}`, noun, isShown: true }])),
    units: new Map(
        units.map((id) => [
            id,
            {
                name: `Unidad ${id}`,
                listingId: listings[0] ?? '',
                status: id.startsWith('s') ? 'STORED' : 'PUBLISHED',
                outOfService: outOfService.includes(id)
            }
        ])
    )
});

function renderers(input: {
    readonly names?: Names;
    readonly pending?: Awaited<ReturnType<PendingUnitChoiceReader>>;
}) {
    const readUnitNames = vi.fn(async () => input.names ?? namesOf([]));
    const readPendingUnitChoice = vi.fn(async () => input.pending ?? null);
    return {
        readUnitNames,
        readPendingUnitChoice,
        all: createUnitDowngradeRenderers({
            siteUrl: 'https://hospeda.test/',
            readUnitNames,
            readPendingUnitChoice
        })
    };
}

const OWNER = '2f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11';
const APPLIED = 'verticals.unit-downgrade-applied';
const REMINDER = 'billing.unit-downgrade-reminder';

const applied = (over: Record<string, unknown> = {}, listing: Record<string, unknown> = {}) => ({
    families: [
        {
            family: 'COMPLEX',
            limit: 2,
            keptBy: 'OLDEST',
            listings: [
                {
                    listingId: 'A',
                    publishedUnitIds: [],
                    storedUnitIds: [],
                    returnedUnitIds: [],
                    ...listing
                }
            ],
            ...over
        }
    ]
});

async function render(
    template: string,
    payload: Record<string, unknown>,
    input: Parameters<typeof renderers>[0]
) {
    const built = renderers(input);
    const renderer = built.all[template];
    if (!renderer) throw new Error(`no renderer for ${template}`);
    const mail = await renderer({ row: row({ template, payload, recipientUserId: OWNER }) });
    // React writes the boundary between two texts as a comment.
    const html = renderToStaticMarkup(mail.react).replaceAll('<!-- -->', '');
    return { ...built, subject: mail.subject, html };
}

describe('units that stayed and units that were stored', () => {
    it('names both lists, the cap and what happens to the stored ones (AC-15.5)', async () => {
        const kept = ids('k', 2);
        const stored = ids('s', 10);
        const { subject, html, readUnitNames } = await render(
            APPLIED,
            applied({}, { publishedUnitIds: kept, storedUnitIds: stored }),
            { names: namesOf([...kept, ...stored]) }
        );

        expect(subject).toBe('Guardamos 10 cabañas por el cupo de tu plan');
        expect(html).toContain('el cupo de tu plan quedó en 2 cabañas.');
        expect(html).toContain('quedó lo que publicaste primero');
        expect(html).toContain('Siguen en tu ficha 2 cabañas:</strong> Unidad k1, Unidad k2.');
        expect(html).toContain(
            `Se guardaron 10 cabañas:</strong> ${stored.map((id) => `Unidad ${id}`).join(', ')}.`
        );
        expect(html).toContain('conserva fotos y calendario');
        expect(html).toContain('https://hospeda.test/es/mi-cuenta/suscripcion/');
        expect(readUnitNames).toHaveBeenCalledWith({
            ownerId: OWNER,
            listingIds: ['A'],
            unitIds: [...kept, ...stored]
        });
    });

    it.each([
        { count: 1, text: 'Se guardó 1 cabaña:</strong> Unidad s1.' },
        { count: 20, text: 'Unidad s19, Unidad s20.' },
        { count: 54, text: 'Unidad s19, Unidad s20 y 34 más.' }
    ])('lists $count units', async ({ count, text }) => {
        const stored = ids('s', count);
        const { html } = await render(APPLIED, applied({}, { storedUnitIds: stored }), {
            names: namesOf(stored)
        });
        expect(html).toContain(text);
        expect(html).not.toContain('Unidad s21');
    });

    it.each([
        ['CHOSEN', 'Respetamos lo que elegiste.'],
        ['CHOSEN_THEN_OLDEST', 'completamos el cupo por antigüedad']
    ])('says who kept the places: %s', async (keptBy, text) => {
        const { html } = await render(
            APPLIED,
            applied({ keptBy }, { publishedUnitIds: ['k1'], storedUnitIds: ['s1'] }),
            { names: namesOf(['k1', 's1']) }
        );
        expect(html).toContain(text);
    });

    it('a plan without units claims no criterion', async () => {
        const { html } = await render(APPLIED, applied({ limit: 0 }, { storedUnitIds: ['s1'] }), {
            names: namesOf(['s1'])
        });
        expect(html).toContain('tu plan quedó sin lugar para cabañas.');
        expect(html).not.toContain('antigüedad');
    });

    it('tells which ones came back, and nothing of stored ones', async () => {
        const { subject, html } = await render(
            APPLIED,
            applied(
                { limit: null, keptBy: null },
                { publishedUnitIds: ['k1', 'r1'], returnedUnitIds: ['r1'] }
            ),
            { names: namesOf(['k1', 'r1'], ['A'], APARTMENT) }
        );
        expect(subject).toBe('Vuelve a verse en tu ficha: 1 departamento');
        expect(html).toContain('Sigue en tu ficha 1 departamento:</strong> Unidad k1.');
        expect(html).toContain('Vuelve a tu ficha 1 departamento:</strong> Unidad r1.');
        expect(html).not.toContain('guard');
    });

    it('escapes what the owner wrote', async () => {
        const { html, subject } = await render(APPLIED, applied({}, { storedUnitIds: ['s1'] }), {
            names: {
                listings: new Map([['A', { name: '<b>Ficha</b>', noun: CABIN, isShown: true }]]),
                units: new Map([
                    [
                        's1',
                        {
                            name: '<img src=x>',
                            listingId: 'A',
                            status: 'STORED',
                            outOfService: false
                        }
                    ]
                ])
            }
        });
        expect(html).toContain('&lt;img src=x&gt;');
        expect(html).toContain('&lt;b&gt;Ficha&lt;/b&gt;');
        expect(html).not.toContain('<img src=x>');
        expect(subject).not.toContain('img');
    });

    it('leaves out a unit deleted meanwhile, and one the reader puts in another listing', async () => {
        const { html, subject } = await render(
            APPLIED,
            applied({}, { storedUnitIds: ['s1', 'deleted', 'foreign'] }),
            {
                names: {
                    listings: new Map([['A', { name: 'Complejo', noun: CABIN, isShown: true }]]),
                    units: new Map([
                        [
                            's1',
                            { name: 'Uno', listingId: 'A', status: 'STORED', outOfService: false }
                        ],
                        [
                            'foreign',
                            { name: 'Ajena', listingId: 'Z', status: 'STORED', outOfService: false }
                        ]
                    ])
                }
            }
        );
        expect(subject).toBe('Guardamos 1 cabaña por el cupo de tu plan');
        expect(html).not.toContain('Ajena');
    });

    it('a unit out of service keeps its place, but is not told as shown', async () => {
        const { html, subject } = await render(
            APPLIED,
            applied({}, { publishedUnitIds: ['k1', 'k2'], storedUnitIds: ['s1'] }),
            { names: namesOf(['k1', 'k2', 's1'], ['A'], CABIN, ['k1']) }
        );
        expect(subject).toBe('Guardamos 1 cabaña por el cupo de tu plan');
        expect(html).toContain('Sigue en tu ficha 1 cabaña:</strong> Unidad k2.');
        expect(html).toContain(
            'no se ve, por estar fuera de servicio, 1 cabaña:</strong> Unidad k1.'
        );
        expect(html).not.toContain('La ficha no se ve');
    });

    it('says that the listing is not shown when nothing it keeps is in service', async () => {
        const names = namesOf(['k1', 's1'], ['A'], CABIN, ['k1']);
        const payload = applied({}, { publishedUnitIds: ['k1'], storedUnitIds: ['s1'] });
        // Shown by a unit this mail does not know of: one that came back later.
        const shown = await render(APPLIED, payload, { names });
        expect(shown.html).not.toContain('La ficha no se ve');

        const hidden = new Map(
            [...names.listings].map(([id, one]) => [id, { ...one, isShown: false }])
        );
        const { html } = await render(APPLIED, payload, { names: { ...names, listings: hidden } });
        expect(html).not.toContain('en tu ficha');
        expect(html).toContain('La ficha no se ve mientras no tenga algo en servicio');
    });

    it('does not announce as shown one that came back out of service', async () => {
        const { html, subject } = await render(
            APPLIED,
            applied(
                { limit: null, keptBy: null },
                { publishedUnitIds: ['k1', 'r1'], returnedUnitIds: ['r1'] }
            ),
            { names: namesOf(['k1', 'r1'], ['A'], CABIN, ['r1']) }
        );
        expect(subject).toBe('Cambió el cupo de tu plan');
        expect(html).not.toContain('Vuelve a tu ficha');
        expect(html).toContain(
            'no se ve, por estar fuera de servicio, 1 cabaña:</strong> Unidad r1.'
        );
    });

    it('leaves out what moved again before the mail went out', async () => {
        const names = namesOf(['k1', 'k2', 's1', 's2']);
        const units = new Map(names.units);
        for (const [id, status] of [
            ['k1', 'STORED'],
            ['s1', 'PUBLISHED']
        ] as const) {
            const unit = units.get(id);
            if (unit) units.set(id, { ...unit, status });
        }
        const payload = applied(
            {},
            { publishedUnitIds: ['k1', 'k2'], storedUnitIds: ['s1', 's2'] }
        );
        const { html } = await render(APPLIED, payload, { names: { ...names, units } });
        expect(html).toContain('Sigue en tu ficha 1 cabaña:</strong> Unidad k2.');
        expect(html).toContain('Se guardó 1 cabaña:</strong> Unidad s2.');
        expect(html).not.toMatch(/Unidad (k1|s1)/);

        units.delete('s2');
        await expect(
            render(APPLIED, payload, { names: { ...names, units } })
        ).rejects.toBeInstanceOf(OutboxMailObsoleteError);
    });

    it('claims nothing is shown on a listing hidden after the change', async () => {
        const names = namesOf(['k1', 'r1', 's1']);
        const hidden = new Map(
            [...names.listings].map(([id, one]) => [id, { ...one, isShown: false }])
        );
        const { html, subject } = await render(
            APPLIED,
            applied(
                {},
                { publishedUnitIds: ['k1', 'r1'], returnedUnitIds: ['r1'], storedUnitIds: ['s1'] }
            ),
            { names: { ...names, listings: hidden } }
        );
        expect(subject).toBe('Guardamos 1 cabaña por el cupo de tu plan');
        expect(html).toContain('Conserva su lugar 1 cabaña:</strong> Unidad k1.');
        expect(html).toContain('Recuperó su lugar 1 cabaña:</strong> Unidad r1.');
        expect(html).toContain('Ahora esta ficha no está publicada.');
        expect(html).not.toContain('en tu ficha');
        expect(html).not.toContain('a tu ficha');
    });

    it('with every changed unit gone there is nothing to send', async () => {
        await expect(
            render(APPLIED, applied({}, { publishedUnitIds: ['k1'], storedUnitIds: ['s1'] }), {
                names: namesOf(['k1'])
            })
        ).rejects.toBeInstanceOf(OutboxMailObsoleteError);
    });
});

describe('the reminder to choose', () => {
    const pending = {
        planName: 'Complejo Básico',
        // Already the 16th in UTC.
        effectiveAt: new Date('2027-03-16T01:00:00.000Z'),
        choices: [{ targetLimit: 2, publishedCount: 12, noun: CABIN }]
    };

    it('says the day in Argentina, the plan, the cap and what stays by default', async () => {
        const { html, readPendingUnitChoice } = await render(
            REMINDER,
            { scheduledChangeId: 'change' },
            { pending }
        );
        expect(html).toContain('15 de marzo de 2027 tu plan pasa a Complejo Básico.');
        expect(html).toContain('hasta 2 cabañas, y hoy tenés 12.');
        expect(html).toContain(
            'Si no elegís, quedan 2 cabañas por antigüedad, empezando por lo que publicaste primero, y se guardan 10.'
        );
        expect(html).toContain('https://hospeda.test/es/mi-cuenta/suscripcion/');
        expect(readPendingUnitChoice).toHaveBeenCalledWith({
            ownerId: OWNER,
            scheduledChangeId: 'change'
        });
    });

    it('is not sent once there is nothing to choose: closed without a retry or an escalation', async () => {
        const h = harness([row({ template: REMINDER, payload: { scheduledChangeId: 'change' } })]);
        const render = renderers({ pending: null }).all[REMINDER];
        if (!render) throw new Error('no renderer');

        const result = await run({ ...h, deps: { ...h.deps, render } });

        expect(h.send).not.toHaveBeenCalled();
        expect(h.outbox.markFailed).toHaveBeenCalledWith(
            expect.objectContaining({ marker: OUTBOX_LAST_ERROR_MARKERS.OBSOLETE })
        );
        expect(h.outbox.recordFailure).not.toHaveBeenCalled();
        expect(h.escalations).toHaveLength(0);
        expect(result).toMatchObject({ suppressed: 1, sent: 0, retried: 0 });
    });
});

describe('the order in the restitution notice', () => {
    const COMMON =
        'Vuelven primero las fichas que publicaste más recientemente, hasta llenar el cupo.';
    const restitution = async (unitListingIds?: readonly string[]) => {
        const renderer = createVerticalListingRenderers({
            siteUrl: 'https://hospeda.test',
            readListingNames: async ({ ids: asked }) => new Map(asked.map((id) => [id, id]))
        })['verticals.listing-restitution'];
        if (!renderer) throw new Error('no renderer');
        const payload = {
            vertical: 'accommodation',
            restoredListingIds: ['A'],
            notRestoredListingIds: ['B'],
            criterion: 'LAST_FELL_FIRST_BACK',
            ...(unitListingIds ? { unitListingIds } : {})
        };
        const { react } = await renderer({
            row: row({ template: 'verticals.listing-restitution', payload })
        });
        return renderToStaticMarkup(react);
    };

    it('is the same for an account without units', async () => {
        const html = await restitution();
        expect(html).toContain(COMMON);
        expect(html).not.toContain('complejos y hoteles');
    });

    it('is the one of units for complexes, and both for a mix', async () => {
        const onlyUnits = await restitution(['A', 'B']);
        expect(onlyUnits).not.toContain('más recientemente');
        expect(onlyUnits).toContain('las que publicaste hace más tiempo');
        const both = await restitution(['A']);
        expect(both).toContain('Entre las fichas de un solo alojamiento');
        expect(both).toContain('En los complejos y hoteles');
    });
});
