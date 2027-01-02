/**
 * HOS-4560 (AC-19.4): a publish stopped by an unanswered agreement proposal opens the response
 * panel right there; leaving the offer lets the owner press Publish again, and nothing
 * publishes by itself.
 */
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingHubPublish } from '@/components/host/editor/ListingHubPublish.client';
import { agreementEntry } from '../../lib/billing/agreed-plan-fixture';

const api = vi.hoisted(() => ({
    publishAccommodation: vi.fn(),
    publishVertical: vi.fn(),
    mine: vi.fn(),
    continuationPreview: vi.fn(),
    continueWithout: vi.fn(),
    refresh: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationEditApi: { publish: api.publishAccommodation },
    publishApi: { publish: api.publishVertical }
}));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: api }));
vi.mock('@/lib/auth-client', () => ({
    useSession: () => ({ data: { user: { email: 'owner@example.test' } }, isPending: false })
}));
vi.mock('@/lib/billing/refresh-subscription-card', () => ({
    scheduleSubscriptionRefresh: api.refresh
}));

const refused = (reason: string) => ({
    ok: false,
    error: { status: 409, code: 'ALREADY_EXISTS', reason, message: 'Refused' }
});
const offer = () => agreementEntry({ canRespond: true, responseState: 'READY' });

beforeEach(() => {
    vi.resetAllMocks();
    api.mine.mockResolvedValue({ ok: true, data: { agreements: [offer()] } });
    api.continuationPreview.mockResolvedValue({
        ok: true,
        data: {
            versionId: offer().version.versionId,
            itemsForgone: { lines: offer().version.lines, items: offer().version.items },
            billingConsequences: ['PUBLIC_PRICES_APPLY'],
            comparison: null
        }
    });
    api.continueWithout.mockResolvedValue({ ok: true, data: { status: 'WITHDRAWN' } });
});

// The panel is lazy: a cold import on a loaded machine outlasts a `findBy` timeout.
beforeAll(() => import('@/components/account/agreements/PublishAgreementResponse.client'), 30_000);

const verticals = [
    ['accommodation', api.publishAccommodation],
    ['venue', api.publishVertical],
    ['experience', api.publishVertical]
] as const;

async function publish(vertical: 'accommodation' | 'venue' | 'experience') {
    const user = userEvent.setup({ delay: null });
    render(
        <ListingHubPublish
            listingId="listing-1"
            vertical={vertical}
            locale="es"
            affordance={{ kind: 'covered', canPublish: true, startsTrial: false, trialDays: null }}
        />
    );
    await user.click(screen.getByRole('button', { name: 'Publicar' }));
    await user.click(screen.getByRole('button', { name: 'Sí, publicar' }));
    return user;
}

describe('publishing with an unanswered agreement proposal', () => {
    it.each(verticals)('opens the three ways out for %s', async (vertical) => {
        api.publishAccommodation.mockResolvedValue(refused('AGREEMENT_RESPONSE_REQUIRED'));
        api.publishVertical.mockResolvedValue(refused('AGREEMENT_RESPONSE_REQUIRED'));
        await publish(vertical);

        for (const name of ['Aceptar propuesta', 'Quiero ajustar algo', 'Seguir sin acuerdo'])
            expect(await screen.findByRole('button', { name })).toBeEnabled();
        expect(screen.queryByRole('button', { name: /publicar/i })).toBeNull();
        expect(document.body.textContent).not.toMatch(/rechaz/i);
    });

    it.each(
        verticals
    )('lets the owner of a %s publish again after leaving the offer, by hand', async (vertical, publishMock) => {
        publishMock.mockResolvedValue(refused('AGREEMENT_RESPONSE_REQUIRED'));
        const user = await publish(vertical);

        await user.click(await screen.findByRole('button', { name: 'Seguir sin acuerdo' }));
        await user.click(
            await screen.findByRole('button', { name: 'Confirmar y seguir sin acuerdo' })
        );

        expect(await screen.findByRole('button', { name: 'Publicar' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Publicar' })).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('tocá publicar otra vez');
        await act(async () => {});
        expect(publishMock).toHaveBeenCalledTimes(1);
        expect(api.refresh).not.toHaveBeenCalled();

        publishMock.mockResolvedValue({ ok: false, error: { status: 500, message: 'x' } });
        await user.click(screen.getByRole('button', { name: 'Publicar' }));
        await user.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(screen.queryByRole('status')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Publicar' }));
        await user.click(screen.getByRole('button', { name: 'Sí, publicar' }));
        expect(publishMock).toHaveBeenCalledTimes(2);
    });

    it('only says to wait while the payment attempt is closing', async () => {
        api.publishAccommodation.mockResolvedValue(refused('AGREEMENT_RESPONSE_CLOSING'));
        await publish('accommodation');

        expect(
            await screen.findByText(
                'Estamos cerrando el intento de pago. Cuando termine vas a poder continuar desde Mi cuenta.'
            )
        ).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Seguir sin acuerdo' })).toBeNull();
        expect(api.mine).not.toHaveBeenCalled();
    });

    it('passes the session mailbox to the card authorization', async () => {
        api.publishAccommodation.mockResolvedValue(refused('AGREEMENT_RESPONSE_REQUIRED'));
        const user = await publish('accommodation');

        await user.click(await screen.findByRole('button', { name: 'Aceptar propuesta' }));

        expect(within(screen.getByRole('dialog')).getByLabelText(/Mercado Pago/)).toHaveValue(
            'owner@example.test'
        );
    });

    const answering = (agreements: unknown[]) => ({ ok: true, data: { agreements } });
    const gone = /Esta propuesta ya no está disponible/;
    const over = /Terminó el plazo para activar este acuerdo/;

    async function openRefused() {
        api.publishAccommodation.mockResolvedValue(refused('AGREEMENT_RESPONSE_REQUIRED'));
        return publish('accommodation');
    }

    /** Leaves the panel by keyboard and checks the button is back, focused and unused. */
    async function leave(user: ReturnType<typeof userEvent.setup>) {
        screen.getByRole('button', { name: 'Volver' }).focus();
        await user.keyboard('{Enter}');
        const button = screen.getByRole('button', { name: 'Publicar' });
        expect(button).toBeEnabled();
        expect(button).toHaveFocus();
        expect(screen.queryByRole('status')).toBeNull();
        await act(async () => {});
        expect(api.publishAccommodation).toHaveBeenCalledTimes(1);
    }

    it('closes the panel and lets the server decide on the next try', async () => {
        const user = await openRefused();
        await screen.findByRole('button', { name: 'Seguir sin acuerdo' });
        await leave(user);

        await user.keyboard('{Enter}');
        await user.click(screen.getByRole('button', { name: 'Sí, publicar' }));
        expect(api.publishAccommodation).toHaveBeenCalledTimes(2);
        expect(
            await screen.findByRole('button', { name: 'Seguir sin acuerdo' })
        ).toBeInTheDocument();
    });

    it('can be closed while the offer is still loading', async () => {
        api.mine.mockReturnValue(new Promise(() => {}));
        await leave(await openRefused());
    });

    it.each([
        ['it was gone before the read', [], gone],
        [
            'it is no longer offered',
            [agreementEntry({ canRespond: true, status: 'WITHDRAWN' })],
            gone
        ],
        [
            'it expired on a card',
            [agreementEntry({ canRespond: true, responseState: 'EXPIRED' })],
            over
        ]
    ])('explains and offers publishing again when %s', async (_case, agreements, text) => {
        api.mine.mockResolvedValue(answering(agreements));
        const user = await openRefused();

        expect(await screen.findByRole('alert')).toHaveTextContent(text);
        expect(screen.queryByRole('button', { name: 'Seguir sin acuerdo' })).toBeNull();
        await leave(user);
    });

    it.each([
        ['withdrawn', 409, 'AGREEMENT_VERSION_NOT_OFFERED', gone],
        ['expired', 409, 'AGREEMENT_OFFER_EXPIRED', over],
        ['not found', 404, undefined, /Este acuerdo ya no está disponible/]
    ])('explains an offer %s while the panel is open', async (_case, status, reason, text) => {
        api.continueWithout.mockResolvedValue({
            ok: false,
            error: { status, reason, message: 'Refused' }
        });
        const user = await openRefused();
        await user.click(await screen.findByRole('button', { name: 'Seguir sin acuerdo' }));
        await user.click(
            await screen.findByRole('button', { name: 'Confirmar y seguir sin acuerdo' })
        );

        expect(await screen.findByRole('alert')).toHaveTextContent(text);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Seguir sin acuerdo' })).toBeNull();
        await leave(user);
    });

    it('explains an offer whose preview names another version', async () => {
        api.continuationPreview.mockResolvedValue({
            ok: true,
            data: { versionId: 'another-version' }
        });
        const user = await openRefused();
        await user.click(await screen.findByRole('button', { name: 'Seguir sin acuerdo' }));

        expect(await screen.findByRole('alert')).toHaveTextContent(gone);
        await leave(user);
    });

    it('keeps an expired manual offer answerable, says so, and can be left', async () => {
        const value = offer();
        value.version.paymentMethod = 'MANUAL';
        value.responseState = 'EXPIRED';
        api.mine.mockResolvedValue(answering([value]));
        const user = await openRefused();

        expect(
            await screen.findByRole('button', { name: 'Seguir sin acuerdo' })
        ).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('Terminó el plazo para pagar');
        await user.click(screen.getByRole('button', { name: 'Volver' }));
        expect(screen.getByRole('button', { name: 'Publicar' })).toHaveFocus();
    });

    it.each([
        ['rejects', () => api.mine.mockRejectedValueOnce(new Error('network'))],
        ['answers an error', () => api.mine.mockResolvedValueOnce({ ok: false, error: {} })]
    ])('retries or leaves when the read %s', async (_case, arrange) => {
        arrange();
        const user = await openRefused();

        expect(await screen.findByRole('alert')).toHaveTextContent(/No pudimos consultar/);
        expect(screen.getByRole('button', { name: 'Volver' })).toBeEnabled();
        await user.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(
            await screen.findByRole('button', { name: 'Seguir sin acuerdo' })
        ).toBeInTheDocument();
        expect(api.mine).toHaveBeenCalledTimes(2);
        await leave(user);
    });

    it('links to My account, and can be left, when the viewer cannot answer', async () => {
        api.mine.mockResolvedValue(answering([agreementEntry()]));
        const user = await openRefused();

        expect(await screen.findByRole('alert')).toHaveTextContent(/propuesta sin responder/);
        expect(screen.getByRole('link', { name: /Mi cuenta/i })).toHaveAttribute(
            'href',
            '/es/mi-cuenta/suscripcion/'
        );
        expect(screen.queryByRole('button', { name: 'Seguir sin acuerdo' })).toBeNull();
        await leave(user);
    });
});
