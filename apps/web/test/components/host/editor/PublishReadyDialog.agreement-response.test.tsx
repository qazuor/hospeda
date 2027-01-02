/**
 * HOS-4560 (AC-19.4): the dialog that offers publishing after a save shows the response panel
 * when an unanswered agreement proposal stops it.
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublishReadyDialog } from '@/components/host/editor/PublishReadyDialog.client';
import { agreementEntry } from '../../../lib/billing/agreed-plan-fixture';

const api = vi.hoisted(() => ({
    publish: vi.fn(),
    mine: vi.fn(),
    continuationPreview: vi.fn(),
    continueWithout: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationEditApi: { publish: api.publish }
}));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: api }));
vi.mock('@/lib/auth-client', () => ({
    useSession: () => ({ data: { user: { email: 'owner@example.test' } }, isPending: false })
}));

const offer = () => agreementEntry({ canRespond: true, responseState: 'READY' });

beforeEach(() => {
    vi.resetAllMocks();
    api.publish.mockResolvedValue({
        ok: false,
        error: {
            status: 409,
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_RESPONSE_REQUIRED',
            message: 'An agreement proposal is awaiting your response'
        }
    });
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

describe('PublishReadyDialog with an unanswered agreement proposal', () => {
    it('only says to wait while the payment attempt is closing', async () => {
        api.publish.mockResolvedValue({
            ok: false,
            error: {
                status: 409,
                code: 'ALREADY_EXISTS',
                reason: 'AGREEMENT_RESPONSE_CLOSING',
                message: 'Refused'
            }
        });
        const user = userEvent.setup({ delay: null });
        render(
            <PublishReadyDialog
                isOpen
                onClose={vi.fn()}
                locale="es"
                accommodationId="acc-1"
                startsTrial={false}
                trialDays={null}
            />
        );

        await user.click(screen.getByRole('button', { name: 'Publicar ahora' }));

        expect(
            await screen.findByText(
                'Estamos cerrando el intento de pago. Cuando termine vas a poder continuar desde Mi cuenta.'
            )
        ).toBeVisible();
        expect(api.mine).not.toHaveBeenCalled();
    });

    it('answers inside the dialog and then offers publishing again, without doing it', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <PublishReadyDialog
                isOpen
                onClose={vi.fn()}
                locale="es"
                accommodationId="acc-1"
                startsTrial={false}
                trialDays={null}
            />
        );

        await user.click(screen.getByRole('button', { name: 'Publicar ahora' }));
        await user.click(await screen.findByRole('button', { name: 'Seguir sin acuerdo' }));
        expect(screen.queryByRole('button', { name: 'Publicar ahora' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Seguir editando' })).toBeVisible();
        await user.click(
            await screen.findByRole('button', { name: 'Confirmar y seguir sin acuerdo' })
        );

        expect(await screen.findByRole('button', { name: 'Publicar ahora' })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Publicar ahora' })).toHaveFocus();
        expect(screen.getByRole('status')).toHaveTextContent('tocá publicar otra vez');
        await act(async () => {});
        expect(api.publish).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole('button', { name: 'Publicar ahora' }));
        expect(api.publish).toHaveBeenCalledTimes(2);
    });

    const dialog = (isOpen: boolean, onClose = vi.fn()) => (
        <PublishReadyDialog
            isOpen={isOpen}
            onClose={onClose}
            locale="es"
            accommodationId="acc-1"
            startsTrial={false}
            trialDays={0}
        />
    );

    async function openPanel(onClose = vi.fn()) {
        const user = userEvent.setup({ delay: null });
        const view = render(dialog(true, onClose));
        await user.click(screen.getByRole('button', { name: 'Publicar ahora' }));
        return { user, view };
    }

    it.each([
        [
            'the offer is gone',
            () => api.mine.mockResolvedValue({ ok: true, data: { agreements: [] } })
        ],
        ['the read fails', () => api.mine.mockRejectedValue(new Error('network'))],
        ['the offer is answerable', () => {}]
    ])('returns to the publish button by keyboard when %s', async (_case, arrange) => {
        arrange();
        const onClose = vi.fn();
        const { user } = await openPanel(onClose);
        await screen.findByRole(_case === 'the offer is answerable' ? 'heading' : 'alert', {
            name: _case === 'the offer is answerable' ? /propuesta sin responder/ : undefined
        });

        screen.getByRole('button', { name: 'Volver' }).focus();
        await user.keyboard('{Enter}');

        expect(screen.getByRole('button', { name: 'Publicar ahora' })).toHaveFocus();
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => {});
        expect(api.publish).toHaveBeenCalledTimes(1);
        await user.keyboard('{Enter}');
        expect(api.publish).toHaveBeenCalledTimes(2);
    });

    it('offers publishing again when it is closed from the panel and reopened', async () => {
        const onClose = vi.fn();
        const { user, view } = await openPanel(onClose);
        await screen.findByRole('button', { name: 'Seguir sin acuerdo' });

        await user.click(screen.getByRole('button', { name: 'Seguir editando' }));
        expect(onClose).toHaveBeenCalledTimes(1);
        view.rerender(dialog(false, onClose));
        view.rerender(dialog(true, onClose));

        expect(await screen.findByRole('button', { name: 'Publicar ahora' })).toBeEnabled();
        expect(screen.queryByRole('button', { name: 'Seguir sin acuerdo' })).toBeNull();
        expect(api.publish).toHaveBeenCalledTimes(1);
    });
});
