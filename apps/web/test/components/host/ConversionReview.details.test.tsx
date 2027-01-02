/**
 * @file ConversionReview.details.test.tsx
 * @description What the owner has to be able to read before accepting, and the way out of each
 * situation (HOS-55, AC-18.2, AC-18.4, AC-18.17). Only `fetch` is replaced.
 */

import type { ConversionPreviewResponse, OwnerConversionDetail } from '@repo/schemas';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    ConversionReview,
    type ConversionReviewProps
} from '@/components/host/ConversionReview.client';
import type { PlanChangeWay } from '@/lib/units/conversion-plan';
import {
    id,
    NAMES,
    NOT_COVERED,
    ownListings,
    type PreviewChanges,
    planContext,
    planNow,
    preview,
    proposal,
    SOURCE,
    TARGET
} from './conversion-fixture';

afterEach(() => vi.unstubAllGlobals());

function show(
    changes: PreviewChanges,
    {
        detail,
        ...props
    }: Partial<ConversionReviewProps> & { detail?: Partial<OwnerConversionDetail> } = {}
) {
    return render(
        <ConversionReview
            locale="es"
            accommodationId={TARGET}
            accommodationName="Cabaña Coral"
            initial={proposal({ preview: preview(changes), ...detail })}
            names={NAMES}
            planContext={planContext()}
            accountEmail="owner@example.test"
            isReadOnly={false}
            {...props}
        />
    );
}

const ACCEPTED = { status: 'ACCEPTED', acceptedAt: new Date('2027-01-02T15:00:00Z') } as const;
const block = (name: string) => within(screen.getByRole('region', { name }));
const plan = () => block('Qué pasa con tu plan');
const stays = () => block('La ficha que queda');
const accept = () => screen.getByRole('button', { name: 'Aceptar la propuesta' });
const HIDDEN = 'Después de aplicarla no se ve hasta que publiques';

type Status = ConversionPreviewResponse['plan']['units'][number]['status'];
const units = (coral: Status, sauce: Status = coral) => [
    { id: id(11), groupId: id(1), name: 'Coral', status: coral },
    { id: id(12), groupId: id(1), name: 'Sauce', status: sauce }
];

describe('the units, before accepting', () => {
    it.each([
        ['the plan covers no unit', NOT_COVERED],
        ['the plan covers them', {}]
    ])('warns that a published listing ends up hidden when %s', (_, changes) => {
        show(
            { plan: { ...changes, units: units('DRAFT'), storedUnitIds: [] } },
            { planContext: planContext({ listings: ownListings('DRAFT') }) }
        );
        const warning = block(HIDDEN).getByText(/está en borrador/);
        expect(warning).toHaveTextContent('estas fichas publicadas desaparecen: Cabaña El Sauce.');
        expect(warning).toHaveTextContent('nada de eso se ve en Hospeda hasta que publiques');
        expect(stays().getByText('Coral').parentElement).toHaveTextContent(
            'Coral: queda en borrador, porque la ficha está en borrador'
        );
        // It is read before anything else.
        const [first] = screen.getAllByRole('heading', { level: 2 });
        expect(first).toHaveTextContent(HIDDEN);
        expect(accept()).toBeInTheDocument();
    });

    it('warns too when the listings could not be read and every unit is left as a draft', () => {
        show({ plan: { units: units('DRAFT') } }, { planContext: planContext({ listings: null }) });
        expect(
            block(HIDDEN).getByText(/^Todas las unidades quedan en borrador/)
        ).toBeInTheDocument();
    });

    it('says it could not check the listing when it already had units', () => {
        const [group] = preview().stays.groups;
        show(
            {
                stays: { groups: group ? [{ ...group, unitCount: 5 }] : [] },
                plan: { units: units('DRAFT') }
            },
            { planContext: planContext({ listings: null }) }
        );
        expect(screen.queryByRole('region', { name: HIDDEN })).toBeNull();
        expect(
            screen.getByText(/^No pudimos comprobar si la ficha que queda está publicada/)
        ).toBeInTheDocument();
    });

    it('does not say so when the listing was read, or nothing is left as a draft', () => {
        const { unmount } = show(
            { plan: { units: units('DRAFT') } },
            { planContext: planContext({ listings: ownListings('PUBLISHED') }) }
        );
        expect(screen.queryByText(/No pudimos comprobar si la ficha/)).toBeNull();
        unmount();
        show({}, { planContext: planContext({ listings: null }) });
        expect(screen.queryByText(/No pudimos comprobar si la ficha/)).toBeNull();
    });

    it('does not warn when the listing that stays is published', () => {
        show({});
        expect(screen.queryByRole('region', { name: HIDDEN })).toBeNull();
    });

    it('with a plan that is short names both, their group and the price they share', () => {
        show({ plan: NOT_COVERED });
        const group = stays().getByText('Cabaña grande').closest('li') as HTMLElement;
        expect(
            within(group)
                .getAllByRole('listitem')
                .map((item) => item.textContent)
        ).toEqual([
            'Coral: necesita un plan que la incluya para publicarse',
            'Sauce: necesita un plan que la incluya para publicarse'
        ]);
        expect(group).toHaveTextContent(/Precio de cada una: \$\s?45\.000/);
        expect(group).toHaveTextContent(
            'Todas quedan con el precio, las personas y las fotos de este grupo, aunque antes tuvieran otros.'
        );
    });

    it('tells apart the units the listing already had', () => {
        const [group] = preview().stays.groups;
        show({ stays: { groups: group ? [{ ...group, unitCount: 5 }] : [] } });
        expect(stays().getByText('Ya estaban en la ficha: 3')).toBeInTheDocument();
        expect(stays().getAllByText(/se publica/)).toHaveLength(2);
    });
});

describe('units that are stored', () => {
    it('with room in the plan blames the listing, and offers no plan', () => {
        show(
            {
                plan: {
                    maxUnits: null,
                    units: units('STORED'),
                    storedUnitIds: [id(11), id(12)]
                }
            },
            { detail: ACCEPTED }
        );
        expect(plan().getByText(/a la ficha le falta algo para publicarse/)).toBeInTheDocument();
        expect(plan().queryByText(/son más de las que podés/)).toBeNull();
        expect(plan().queryByText('Planes que alcanzan')).toBeNull();
        expect(plan().queryByRole('link')).toBeNull();
        expect(stays().getByText('Coral').parentElement).toHaveTextContent(
            'queda guardada, porque a la ficha le falta algo para publicarse'
        );
    });

    it('with the cap exceeded says so, and offers the plans the owner does not have', () => {
        show(
            {
                plan: {
                    maxUnits: 1,
                    units: units('PUBLISHED', 'STORED'),
                    storedUnitIds: [id(12)]
                }
            },
            {
                detail: ACCEPTED,
                planContext: planContext({
                    now: planNow({ slug: 'complex-mini', name: 'Complejo Mini' })
                })
            }
        );
        expect(plan().getByText(/son más de las que podés tener publicadas/)).toBeInTheDocument();
        expect(plan().getByText('Complejo Básico')).toBeInTheDocument();
        expect(plan().queryByText('Complejo Mini')).toBeNull();
        expect(stays().getByText('Sauce').parentElement).toHaveTextContent(
            'Sauce: queda guardada, porque no entra en lo que tenés hoy'
        );
    });
});

describe('a corrected price', () => {
    const two = (unitName: string): PreviewChanges => {
        const [big] = preview().stays.groups;
        return {
            stays: {
                groups: big
                    ? [big, { ...big, id: id(2), name: 'Cabaña chica', priceMinor: 3_000_000 }]
                    : []
            },
            plan: {
                units: [
                    { id: id(11), groupId: id(1), name: 'Coral', status: 'PUBLISHED' },
                    { id: id(12), groupId: id(2), name: unitName, status: 'PUBLISHED' }
                ]
            },
            notices: [{ code: 'PRICE_CORRECTED', listingId: SOURCE }]
        };
    };

    it('says whose it is, the only group and its price', () => {
        show({ notices: [{ code: 'PRICE_CORRECTED', listingId: SOURCE }] });
        expect(block('Para tener en cuenta').getByRole('listitem')).toHaveTextContent(
            /^El equipo corrigió el precio de Cabaña El Sauce\. Queda en Cabaña grande, con este precio: \$\s?45\.000\.$/
        );
    });

    // A unit may have the name of another listing: the team names them.
    it.each([
        'Cabaña El Sauce',
        'Otra'
    ])('does not guess among groups, with a unit called %s', (unitName) => {
        show(two(unitName));
        expect(block('Para tener en cuenta').getByRole('listitem')).toHaveTextContent(
            'Esta página no sabe en cuál de las unidades quedó.'
        );
    });
});

describe('accepted, with a new obstacle', () => {
    it('says one thing: it is accepted, and what is left to solve', () => {
        show(
            {
                impediments: [
                    { code: 'PAID_ADDON', listingIds: [SOURCE], details: { listingIds: [SOURCE] } }
                ]
            },
            { detail: ACCEPTED }
        );
        expect(
            screen.getByText(/^Ya aceptaste esta propuesta el .* hay algo que resolver/)
        ).toBeInTheDocument();
        expect(
            block('Lo que falta resolver antes de aplicarla').getByText(/complemento pago en curso/)
        ).toBeInTheDocument();
        expect(screen.queryByText('Todavía no se puede aceptar')).toBeNull();
        expect(screen.queryByText(/El equipo la va a aplicar/)).toBeNull();
    });
});

describe('a date that waits', () => {
    const date = '15 de enero de 2027';

    it('of a plan that is short tells what happens to the units', () => {
        const now = planNow({
            scheduled: { kind: 'CHANGE', date, slug: 'owner-pro', name: 'Pro' }
        });
        show({}, { planContext: planContext({ now }) });
        expect(
            plan().getByText(/^El 15 de enero de 2027 empieza tu cambio al plan Pro\./)
        ).toHaveTextContent(
            'Desde ese día las publicadas que no entren dejan de verse y quedan guardadas'
        );
        expect(document.body).not.toHaveTextContent('sigue valiendo');
    });

    it('of a plan nobody can compare says that it is not known', () => {
        const now = planNow({ scheduled: { kind: 'CHANGE', date, slug: null, name: null } });
        show({}, { planContext: planContext({ now }) });
        expect(plan().getByText(/No sabemos si alcanza para todas/)).toBeInTheDocument();
    });

    it('of the end of the plan tells the day and what happens to the units', () => {
        const now = planNow({
            name: 'Complejo Básico',
            scheduled: { kind: 'END', date, slug: null, name: null }
        });
        show({}, { planContext: planContext({ now }) });
        expect(
            plan().getByText(/^Diste de baja tu plan Complejo Básico: termina el 15 de enero/)
        ).toHaveTextContent('las unidades que estén publicadas dejan de verse y quedan guardadas');
    });
});

describe('the way to another plan', () => {
    it.each<[PlanChangeWay['kind'], string | null, RegExp, string, string]>([
        ['GRANTED', null, /es un beneficio de Hospeda/, 'Escribir al equipo', 'contacto'],
        ['MANUAL', null, /por fuera de la tarjeta/, 'Escribir al equipo', 'contacto'],
        ['SUSPENDED', null, /está suspendida/, 'Ir a mi suscripción', 'mi-cuenta/suscripcion'],
        ['PAUSED', null, /Reanudala/, 'Ir a mi suscripción', 'mi-cuenta/suscripcion'],
        ['GRACE', null, /pago pendiente/, 'Ir a mi suscripción', 'mi-cuenta/suscripcion'],
        ['ENDING', null, /Cuando termine/, 'Ir a mi suscripción', 'mi-cuenta/suscripcion'],
        ['CHECKOUT_OPEN', null, /esperando/, 'Ir a mi suscripción', 'mi-cuenta/suscripcion'],
        ['COURTESY', null, /cuando termine la/, 'Ir a mi suscripción', 'mi-cuenta/suscripcion'],
        ['COURTESY', '1 de marzo', /desde el 1 de marzo/, 'Ir a mi suscripción', 'mi-cuenta']
    ])('%s (%s) says what to do instead of changing', (kind, date, text, link, path) => {
        const now = planNow({ change: { kind, date } });
        show({ plan: NOT_COVERED }, { detail: ACCEPTED, planContext: planContext({ now }) });
        expect(plan().getByText(text)).toBeInTheDocument();
        expect(plan().getByRole('link', { name: link })).toHaveAttribute(
            'href',
            expect.stringContaining(`/es/${path}`)
        );
        expect(plan().queryByRole('link', { name: 'Cambiar de plan' })).toBeNull();
    });
});

describe('a suspended plan that is enough', () => {
    it('says it has to be active again, and offers no other', () => {
        const now = planNow({
            state: 'INACTIVE',
            slug: 'complex-basico',
            name: 'Complejo Básico',
            change: { kind: 'SUSPENDED', date: null }
        });
        show({ plan: NOT_COVERED }, { detail: ACCEPTED, planContext: planContext({ now }) });
        expect(
            plan().getByText(
                'Tu plan Complejo Básico incluye todas las unidades, pero primero tiene que volver a estar activo.'
            )
        ).toBeInTheDocument();
        expect(plan().queryByText('Planes que alcanzan')).toBeNull();
    });
});

describe('who cannot answer now', () => {
    const PATH = `/es/mi-cuenta/propiedades/${TARGET}/conversion/`;
    const refuse = (status: number, code: string) => {
        const bodies: unknown[] = [];
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
                bodies.push(JSON.parse(String(init?.body ?? 'null')));
                return String(url).includes('send-verification-email')
                    ? Response.json({ status: true })
                    : Response.json({ success: false, error: { code, message: 'x' } }, { status });
            })
        );
        window.history.pushState({}, '', PATH);
        return bodies;
    };

    it('with the session closed signs in again and comes back here', async () => {
        const bodies = refuse(401, 'UNAUTHORIZED');
        show({});
        await userEvent.click(accept());
        expect(await screen.findByText(/^Se cerró tu sesión/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Volver a ingresar' })).toHaveAttribute(
            'href',
            `/es/auth/signin/?returnUrl=${encodeURIComponent(PATH)}`
        );
        expect(screen.queryByRole('button', { name: 'Aceptar la propuesta' })).toBeNull();
        expect(bodies).toHaveLength(1);
    });

    it('with the email not verified sends it again, and its link comes back here', async () => {
        const bodies = refuse(403, 'EMAIL_NOT_VERIFIED');
        show({});
        await userEvent.click(accept());
        expect(await screen.findByText(/primero tenés que verificar tu email/)).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Mandarme el email de nuevo' }));
        expect(
            await screen.findByText(/^Te mandamos el enlace a owner@example.test/)
        ).toBeInTheDocument();
        expect(bodies[1]).toEqual({
            email: 'owner@example.test',
            callbackURL: expect.stringContaining(encodeURIComponent(PATH))
        });
        expect(accept()).toBeEnabled();
    });

    it('without permission says so and links to the team', async () => {
        refuse(403, 'FORBIDDEN');
        show({});
        await userEvent.click(accept());
        expect(await screen.findByText(/no tiene permiso para responder/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Escribir al equipo' })).toBeInTheDocument();
    });
});

describe('a single listing', () => {
    const NOTHING = { lost: { listings: [], items: [] } };
    const lost = () => block('Lo que se pierde');

    it('loses nothing when nothing is warned', () => {
        show(NOTHING);
        expect(lost().getByText(/^No se pierde nada/)).toBeInTheDocument();
    });

    it.each([
        { code: 'PHOTOS_ARCHIVED' as const, count: 3 },
        { code: 'PROMOTIONS_ENDING' as const, count: 1 }
    ])('does not say "nothing" with $code', (notice) => {
        show({ ...NOTHING, notices: [notice] });
        expect(lost().queryByText(/No se pierde nada/)).toBeNull();
        expect(lost().getByText(/hay algo que deja de verse o termina/)).toBeInTheDocument();
    });
});
