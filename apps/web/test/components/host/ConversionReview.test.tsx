/**
 * @file ConversionReview.test.tsx
 * @description The owner reads the proposal to join their listings and answers it (HOS-55, AC-18.2,
 * AC-18.4, AC-18.17), over the real requests: only `fetch` is replaced.
 */

import type { OwnerConversionDetail } from '@repo/schemas';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ConversionReview,
    type ConversionReviewProps
} from '@/components/host/ConversionReview.client';
import {
    CONVERSION,
    HASH,
    id,
    NAMES,
    NEW_HASH,
    NOT_COVERED,
    planContext,
    preview,
    proposal,
    SOURCE,
    TARGET
} from './conversion-fixture';

const PATH = `/api/v1/protected/accommodations/${TARGET}/conversion`;
const READ = `GET ${PATH}`;
const ACCEPT = `POST ${PATH}/${CONVERSION}/accept`;
const DECLINE = `POST ${PATH}/${CONVERSION}/decline`;

type Answer = () => Response | Promise<Response>;
const ok =
    (data: unknown): Answer =>
    () =>
        Response.json({ success: true, data });
const fail =
    (status: number, code: string): Answer =>
    () =>
        Response.json({ success: false, error: { code, message: 'x' } }, { status });
const offline: Answer = () => {
    throw new TypeError('Failed to fetch');
};

let answers: Record<string, Answer>;
let sent: { readonly request: string; readonly body: unknown }[];

beforeEach(() => {
    answers = {};
    sent = [];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
            const address = new URL(url instanceof Request ? url.url : String(url), 'http://x');
            const request = `${init?.method ?? 'GET'} ${address.pathname}`;
            sent.push({ request, body: init?.body ? JSON.parse(String(init.body)) : undefined });
            const answer = answers[request];
            if (!answer) throw new Error(`Unexpected ${request}`);
            return answer();
        })
    );
});
afterEach(() => vi.unstubAllGlobals());

const requests = (): readonly string[] => sent.map(({ request }) => request);

/** The detail as the answer of accept or decline, which has no preview. */
function answered(status: OwnerConversionDetail['status']) {
    const { preview: _preview, planHash: _planHash, ...rest } = proposal();
    return { ...rest, status, acceptedAt: status === 'ACCEPTED' ? '2027-01-02T01:30:00Z' : null };
}

function renderReview(props: Partial<ConversionReviewProps> = {}) {
    return render(
        <ConversionReview
            locale="es"
            accommodationId={TARGET}
            accommodationName="Cabañas del Río"
            initial={proposal()}
            names={NAMES}
            planContext={planContext()}
            isReadOnly={false}
            {...props}
        />
    );
}

const block = (name: string) => within(screen.getByRole('region', { name }));
const acceptButton = () => screen.getByRole('button', { name: 'Aceptar la propuesta' });
const declineButton = () => screen.getByRole('button', { name: 'Rechazar' });
const queryAnswers = () => screen.queryAllByRole('button');
const focused = () => document.activeElement?.textContent ?? '';

async function confirmDecline(): Promise<void> {
    await userEvent.click(declineButton());
    const dialog = await screen.findByRole('alertdialog', { name: '¿Rechazar la propuesta?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rechazar la propuesta' }));
}

describe('what the owner reads', () => {
    it('tells what stays, what moves and what is lost', () => {
        renderReview();

        const stays = block('La ficha que queda');
        expect(stays.getByText('Cabañas del Río')).toBeInTheDocument();
        expect(stays.getByText('/es/alojamientos/cabanas-del-rio/')).toBeInTheDocument();
        expect(stays.getByRole('listitem')).toHaveTextContent(
            /Cabaña grande.*Cantidad: 2.*Personas: 4.*45\.000/
        );
        const moves = block('Lo que pasa a la ficha que queda');
        expect(moves.getByText('Reseñas').nextSibling).toHaveTextContent('3');
        expect(moves.queryByText('Veces guardada como favorita')).toBeNull();
        const lost = block('Lo que se pierde');
        expect(lost.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
            'Cabaña El Sauce',
            'Los textos',
            'Los videos',
            'Las promociones',
            'Las estadísticas y las vistas'
        ]);
    });

    it('tells the corrected address with its reason, and the corrected price', () => {
        renderReview({
            initial: proposal({
                preview: preview({
                    notices: [
                        {
                            code: 'ADDRESS_CORRECTED',
                            listingId: SOURCE,
                            street: 'Los Ceibos',
                            number: '120',
                            destinationId: id(300),
                            reason: 'Tenía la calle de al lado'
                        },
                        { code: 'PRICE_CORRECTED', listingId: TARGET }
                    ]
                })
            })
        });
        const notices = block('Para tener en cuenta')
            .getAllByRole('listitem')
            .map((item) => item.textContent);
        expect(notices).toEqual([
            'El equipo corrigió la dirección de Cabaña El Sauce. Dirección corregida: Los Ceibos 120, Concepción del Uruguay. Motivo: Tenía la calle de al lado',
            'El equipo corrigió el precio de la ficha que queda. Los precios de arriba ya son los que van a quedar.'
        ]);
    });

    it('drops no warning, item or name it does not know', () => {
        const initial = proposal({
            preview: preview({
                lost: {
                    items: ['TEXTS', 'SOMETHING_NEW'],
                    amenityIds: [id(400), id(401)],
                    featureIds: [id(500)]
                }
            })
        });
        const unknown = JSON.parse('{"code":"SOMETHING_NEW","secret":"x"}');
        renderReview({
            initial: {
                ...initial,
                preview: initial.preview && { ...initial.preview, notices: [unknown] }
            }
        });
        expect(block('Para tener en cuenta').getByRole('listitem')).toHaveTextContent(
            'Hay un aviso más que esta página no sabe mostrar.'
        );
        const lost = block('Lo que se pierde');
        for (const text of [
            'Otros datos que esta página no sabe nombrar',
            'Pileta',
            'Otras sin nombre disponible: 1',
            'Vista al río'
        ]) {
            expect(lost.getByText(text)).toBeInTheDocument();
        }
        expect(document.body.textContent).not.toContain('SOMETHING_NEW');
    });

    it.each(['PAID_ADDON', 'SOMETHING_NEW'])('does not let accept with an obstacle: %s', (code) => {
        renderReview({
            initial: proposal({
                preview: preview({
                    impediments: [{ code, listingIds: [SOURCE], details: { listingIds: [SOURCE] } }]
                })
            })
        });
        expect(block('Todavía no se puede aceptar').getByRole('listitem')).toHaveTextContent(
            'Fichas: Cabaña El Sauce.'
        );
        expect(screen.queryByRole('button', { name: 'Aceptar la propuesta' })).toBeNull();
        expect(declineButton()).toBeInTheDocument();
        expect(document.body.textContent).not.toContain(code);
    });

    it('says so when it was opened from a listing that disappears', () => {
        renderReview({ accommodationId: SOURCE, accommodationName: 'Cabaña El Sauce' });
        expect(
            screen.getByText(
                'Abriste esto desde Cabaña El Sauce, una de las fichas que desaparecen.'
            )
        ).toBeInTheDocument();
    });
});

describe('accepting', () => {
    it('sends the hash on the screen to the listing that stays, once', async () => {
        let release: (response: Response) => void = () => undefined;
        answers[ACCEPT] = () =>
            new Promise((resolve) => {
                release = resolve;
            });
        renderReview({ accommodationId: SOURCE });

        const button = acceptButton();
        // Same tick: React has not rendered the loading state yet.
        act(() => {
            button.click();
            button.click();
        });
        await waitFor(() => expect(requests()).toEqual([ACCEPT]));
        fireEvent.click(acceptButton());
        release(Response.json({ success: true, data: answered('ACCEPTED') }));

        // 01:30 UTC of the 2nd is still the 1st in Argentina.
        expect(
            await screen.findByText(
                'Aceptaste esta propuesta el 1 de enero de 2027. El equipo la va a aplicar.'
            )
        ).toBeInTheDocument();
        expect(sent).toEqual([{ request: ACCEPT, body: { planHash: HASH } }]);
        expect(queryAnswers()).toEqual([]);
        expect(focused()).toContain('Aceptaste esta propuesta');
    });

    it('with a change of the team reads again, accepts nothing and asks to read', async () => {
        answers[ACCEPT] = fail(409, 'CONVERSION_STALE');
        answers[READ] = ok(
            proposal({
                planHash: NEW_HASH,
                preview: preview({ stays: { name: 'Complejo Del Río' } })
            })
        );
        renderReview();
        await userEvent.click(acceptButton());

        expect(await screen.findByText('Complejo Del Río')).toBeInTheDocument();
        expect(requests()).toEqual([ACCEPT, READ]);
        expect(focused()).toContain('Leela de nuevo antes de decidir.');

        answers[ACCEPT] = ok(answered('ACCEPTED'));
        await userEvent.click(acceptButton());
        await screen.findByText(/Aceptaste esta propuesta el/);
        expect(sent.at(-1)).toEqual({ request: ACCEPT, body: { planHash: NEW_HASH } });
    });

    it('blocks the answer while the team has to update the proposal', async () => {
        answers[ACCEPT] = fail(409, 'CONVERSION_STALE');
        answers[READ] = ok(proposal({ planHash: null, preview: null }));
        renderReview();
        await userEvent.click(acceptButton());
        expect(await screen.findByText(/el equipo tiene que actualizar/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Aceptar la propuesta' })).toBeNull();
    });

    it.each([
        ['the network', offline],
        ['a 500', fail(500, 'INTERNAL_ERROR')]
    ])('after a failure of %s reads how it ended before offering it again', async (_, failure) => {
        answers[ACCEPT] = failure;
        answers[READ] = ok(proposal());
        renderReview();
        await userEvent.click(acceptButton());
        expect(await screen.findByText(/la propuesta sigue sin aceptar/)).toBeInTheDocument();
        expect(requests().filter((request) => request === READ)).toHaveLength(1);
        expect(acceptButton()).toBeEnabled();
    });

    it('says it was accepted when the answer got lost but arrived', async () => {
        answers[ACCEPT] = offline;
        answers[READ] = ok(
            proposal({ status: 'ACCEPTED', acceptedAt: new Date('2027-01-02T15:00:00Z') })
        );
        renderReview();
        await userEvent.click(acceptButton());
        expect(
            await screen.findByText(/Aceptaste esta propuesta el 2 de enero de 2027/)
        ).toBeInTheDocument();
        expect(screen.queryByText(/sigue sin aceptar/)).toBeNull();
        expect(queryAnswers()).toEqual([]);
    });

    it('with nothing to read keeps the answers blocked until it is checked', async () => {
        answers[ACCEPT] = offline;
        answers[READ] = offline;
        renderReview();
        await userEvent.click(acceptButton());
        expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos confirmar');
        expect(queryAnswers().map((button) => button.textContent)).toEqual(['Comprobar ahora']);

        answers[READ] = ok(proposal());
        await userEvent.click(screen.getByRole('button', { name: 'Comprobar ahora' }));
        expect(await screen.findByText(/La propuesta sigue sin respuesta/)).toBeInTheDocument();
        expect(acceptButton()).toBeEnabled();
    });

    it('tells it is no longer open when the proposal is gone', async () => {
        answers[ACCEPT] = fail(409, 'CONVERSION_STALE');
        answers[READ] = ok(null);
        renderReview();
        await userEvent.click(acceptButton());
        expect(await screen.findByText(/Esta propuesta ya no está abierta/)).toBeInTheDocument();
        expect(queryAnswers()).toEqual([]);
        expect(screen.queryByRole('region')).toBeNull();
    });
});

describe('declining', () => {
    it('asks first, then declines and leaves the focus on what happened', async () => {
        answers[DECLINE] = ok(answered('DECLINED'));
        renderReview();
        await userEvent.click(declineButton());
        const dialog = await screen.findByRole('alertdialog');
        expect(sent).toEqual([]);
        await userEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(sent).toEqual([]);

        await confirmDecline();
        expect(await screen.findByText(/Rechazaste la propuesta/)).toBeInTheDocument();
        expect(requests()).toEqual([DECLINE]);
        expect(queryAnswers()).toEqual([]);
        await waitFor(() => expect(focused()).toContain('Rechazaste la propuesta'));
    });

    it('says it was not declined when it had been accepted before', async () => {
        answers[DECLINE] = fail(409, 'CONVERSION_STALE');
        answers[READ] = ok(proposal({ status: 'ACCEPTED', acceptedAt: new Date() }));
        renderReview();
        await confirmDecline();
        expect(await screen.findByText(/No pudimos registrar el rechazo/)).toBeInTheDocument();
        expect(screen.getByText(/El equipo la va a aplicar/)).toBeInTheDocument();
    });
});

describe('the plan', () => {
    const plan = () => block('Qué pasa con tu plan');
    const accepted = (changes: Parameters<typeof preview>[0]) =>
        proposal({
            status: 'ACCEPTED',
            acceptedAt: new Date('2027-01-02T15:00:00Z'),
            preview: preview(changes)
        });

    it('offers no change when it is enough, before and after accepting', () => {
        const { unmount } = renderReview();
        expect(plan().getByText('Aceptar no cambia tu plan ni te cobra nada.')).toBeInTheDocument();
        expect(plan().getByText(/No hace falta que cambies de plan/)).toBeInTheDocument();
        expect(plan().getByText('Se publican').nextSibling).toHaveTextContent('2 (Coral y Sauce)');
        unmount();
        renderReview({ initial: accepted({}) });
        expect(plan().queryByRole('link')).toBeNull();
        expect(plan().queryByText('Planes que alcanzan')).toBeNull();
    });

    it('shows the plans that are enough only after accepting', async () => {
        answers[ACCEPT] = ok(answered('ACCEPTED'));
        renderReview({ initial: proposal({ preview: preview({ plan: NOT_COVERED }) }) });
        expect(plan().getByText(/^Tu plan Pro no incluye estas unidades/)).toBeInTheDocument();
        expect(plan().queryByText('Complejo Básico')).toBeNull();
        expect(plan().queryByRole('link')).toBeNull();

        await userEvent.click(acceptButton());
        expect(await plan().findByText('Planes que alcanzan')).toBeInTheDocument();
        expect(
            plan()
                .getAllByRole('listitem')
                .map((item) => item.textContent)
        ).toEqual(['Complejo BásicoUnidades: hasta 5Fotos por unidad: hasta 10']);
        expect(plan().getByRole('link', { name: 'Cambiar de plan' })).toHaveAttribute(
            'href',
            '/es/mi-cuenta/suscripcion/'
        );
        // Only the answer went out: no payment or plan change starts here.
        expect(requests()).toEqual([ACCEPT]);
    });

    it('tells which units are stored when it covers only some', () => {
        renderReview({
            initial: proposal({
                preview: preview({
                    plan: {
                        maxUnits: 1,
                        units: [
                            { id: id(11), groupId: id(1), name: 'Coral', status: 'PUBLISHED' },
                            { id: id(12), groupId: id(1), name: 'Sauce', status: 'STORED' }
                        ],
                        storedUnitIds: [id(12)]
                    }
                })
            })
        });
        expect(plan().getByText('Se publican').nextSibling).toHaveTextContent('1 (Coral)');
        expect(plan().getByText('Quedan guardadas').nextSibling).toHaveTextContent('1 (Sauce)');
    });

    it('without a plan says so and links to the prices', () => {
        renderReview({
            initial: accepted({ plan: NOT_COVERED }),
            planContext: planContext({ now: { state: 'NONE' } })
        });
        expect(plan().getByText(/^Hoy no tenés un plan vigente/)).toBeInTheDocument();
        expect(plan().getByRole('link', { name: 'Ver los planes' })).not.toHaveAttribute(
            'href',
            '/es/mi-cuenta/suscripcion/'
        );
    });

    it('tells the date of a change that waits, and offers nothing else when it is enough', () => {
        renderReview({
            initial: accepted({ plan: NOT_COVERED }),
            planContext: planContext({
                now: {
                    state: 'LIVE',
                    name: 'Pro',
                    scheduled: {
                        date: '15 de enero de 2027',
                        slug: 'complex-basico',
                        name: 'Complejo Básico'
                    }
                }
            })
        });
        expect(
            plan().getByText(
                'El 15 de enero de 2027 empieza tu cambio al plan Complejo Básico. Ese plan alcanza para todas las unidades. Lo que aceptes sigue valiendo hasta esa fecha, mientras tus fichas no cambien.'
            )
        ).toBeInTheDocument();
        expect(plan().queryByRole('link')).toBeNull();
    });

    it.each([
        ['none is on sale', { options: [] }, /Hoy no hay a la venta/, 'Escribir al equipo'],
        [
            'none is enough',
            { loaded: { complexUnits: 9, hotelRooms: 0 } },
            /Ningún plan de los que se venden hoy alcanza/,
            'Escribir al equipo'
        ],
        ['they could not be read', { options: null }, /No pudimos calcular/, 'Cambiar de plan']
    ])('when %s says it', (_, context, text, link) => {
        renderReview({
            initial: accepted({ plan: NOT_COVERED }),
            planContext: planContext(context)
        });
        expect(plan().getByText(text)).toBeInTheDocument();
        expect(plan().getByRole('link', { name: link })).toBeInTheDocument();
        expect(plan().queryByText('Planes que alcanzan')).toBeNull();
    });
});

describe('each state', () => {
    it.each([
        ['REQUESTED', /todavía está preparando/],
        ['PREPARED', /todavía está preparando/],
        ['SENT', /el equipo tiene que actualizar la propuesta/],
        ['ACCEPTED', /tus fichas cambiaron después/]
    ] as const)('%s with nothing to read has nothing to accept', (status, text) => {
        renderReview({ initial: proposal({ status, preview: null, planHash: null }) });
        expect(screen.getByText(text)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Aceptar la propuesta' })).toBeNull();
    });

    it('APPLIED links to the listing that stays', () => {
        renderReview({ initial: proposal({ status: 'APPLIED', preview: null, planHash: null }) });
        expect(screen.getByRole('link', { name: 'Ver la ficha' })).toHaveAttribute(
            'href',
            `/es/mi-cuenta/propiedades/${TARGET}/editar/`
        );
        expect(queryAnswers()).toEqual([]);
    });

    it.each([
        'SENT',
        'ACCEPTED'
    ] as const)('a support session reads %s and cannot act', (status) => {
        renderReview({
            initial: proposal({ status, preview: preview({ plan: NOT_COVERED }) }),
            isReadOnly: true
        });
        expect(screen.getByText('Cabañas del Río')).toBeInTheDocument();
        expect(queryAnswers()).toEqual([]);
        expect(screen.queryAllByRole('link')).toEqual([]);
    });
});
