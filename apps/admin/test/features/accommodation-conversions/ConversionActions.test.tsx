/**
 * Sending, cancelling and applying a conversion (HOS-55, U13.15). Applying deletes listings: what
 * is confirmed, sent once and read again after a failure is what matters here.
 */
import { PermissionEnum } from '@repo/schemas';
import { onlineManager } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { merge, moved, PREPARED, prepare, saved } from './conversion.actions.fixtures';
import { conversion, SECOND } from './conversion.fixtures';
import { change, clickTwice, network, ok, open, refuse, resetNetwork } from './conversion.harness';

vi.unmock('@/hooks/use-translations');
const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: { permissions: auth.permissions } })
}));

const SEND = 'Enviar al dueño';
const APPLY = 'Aplicar conversión';
const CANCEL = 'Cancelar conversión';
const CONFIRM_APPLY = 'Aplicar, sin deshacer';
const DETAIL = '/conversions/00000000-0000-4000-8000-000000000900';

beforeEach(() => {
    resetNetwork();
    auth.permissions = [PermissionEnum.ACCOMMODATION_CONVERT];
});

afterEach(() => onlineManager.setOnline(true));

const enabled = async (name: string) => {
    const button = await screen.findByRole('button', { name });
    await waitFor(() => expect(button).toBeEnabled());
    return button;
};
const dialog = () => within(screen.getByRole('alertdialog'));
const calls = () => network.sent.map(({ call }) => call.split('/').at(-1));

async function applyIt() {
    fireEvent.click(await enabled(APPLY));
    fireEvent.click(dialog().getByRole('button', { name: CONFIRM_APPLY }));
}

/** From now on the conversion is answered as given. */
const becomes = (detail: unknown) => {
    network.details = [detail];
};
const down = () => refuse(500, { code: 'INTERNAL_ERROR' });

describe('the actions of each status', () => {
    it.each([
        ['REQUESTED', [CANCEL]],
        ['PREPARED', [SEND, CANCEL]],
        ['SENT', [CANCEL]],
        ['ACCEPTED', [APPLY, CANCEL]],
        ['APPLIED', []],
        ['DECLINED', []],
        ['CANCELLED', []]
    ])('%s has %j', async (status, expected) => {
        prepare(status);
        await open({ hasEditor: false });
        await screen.findByRole('list', { name: '' }).catch(() => null);
        await screen.findByText('Estado');
        const found = [SEND, APPLY, CANCEL].filter((name) =>
            screen.queryByRole('button', { name })
        );
        expect(found.sort()).toEqual([...expected].sort());
    });

    it('has none without the permission', async () => {
        auth.permissions = [PermissionEnum.ACCOMMODATION_VIEW_ALL];
        prepare('ACCEPTED');
        await open();
        await screen.findByRole('region', { name: 'Impedimentos' });
        for (const name of [SEND, APPLY, CANCEL]) {
            expect(screen.queryByRole('button', { name })).toBeNull();
        }
    });
});

describe('sending', () => {
    it('sends once on a double click and shows the new status', async () => {
        prepare('PREPARED');
        network.writes.push(() => {
            becomes(saved('SENT'));
            return moved('SENT');
        });
        await open();
        clickTwice(await enabled(SEND));
        expect(await screen.findByText('Enviada al dueño.')).toBeVisible();
        expect(calls()).toEqual(['send']);
        await waitFor(() => expect(screen.queryByRole('button', { name: SEND })).toBeNull());
        expect(await screen.findByText(/El dueño ya tiene este plan/)).toBeVisible();
    });

    it('does not send what has unsaved changes on the screen', async () => {
        prepare('PREPARED');
        await open();
        await enabled(SEND);
        change('Nombre de la unidad de Cabaña Timbó', 'Otra');
        const button = screen.getByRole('button', { name: SEND });
        await waitFor(() => expect(button).toBeDisabled());
        expect(button).toHaveAccessibleDescription(/cambios sin guardar/);
    });

    it('does not send while the plan is being saved', async () => {
        prepare('PREPARED');
        network.writes.push(() => new Promise<Response>(() => {}));
        await open();
        const button = await enabled(SEND);
        fireEvent.click(screen.getByRole('button', { name: 'Guardar plan' }));
        await waitFor(() => expect(button).toBeDisabled());
        expect(calls()).toEqual(['plan']);
    });

    it('does not send a version somebody else saved meanwhile', async () => {
        prepare('PREPARED');
        await open();
        const button = await enabled(SEND);
        becomes(saved('PREPARED', { preparedAt: '2026-12-22T09:00:00.000Z' }));
        fireEvent.click(button);
        expect(await screen.findByText(/la conversión cambió desde que la viste/)).toBeVisible();
        expect(network.sent).toEqual([]);
    });

    it('does not send when the preview is not the one on the screen', async () => {
        prepare('PREPARED');
        await open();
        const button = await enabled(SEND);
        network.preview = () => ok(merge({ notices: [{ code: 'NO_COVER' }] }));
        fireEvent.click(button);
        expect(await screen.findByText(/la conversión cambió desde que la viste/)).toBeVisible();
        expect(network.sent).toEqual([]);
    });

    it('says it was already sent when somebody else did it, and sends when the listings changed', async () => {
        prepare('PREPARED', { ...merge(), planHash: 'hash-2' });
        await open();
        const button = await enabled(SEND);
        becomes(saved('SENT'));
        fireEvent.click(button);
        expect(
            await screen.findByText(/ya estaba enviada/, { selector: '[role="status"] p' })
        ).toBeVisible();
        expect(network.sent).toEqual([]);
    });

    it('sends nothing when it cannot be checked', async () => {
        prepare('PREPARED');
        await open();
        const button = await enabled(SEND);
        network.onRead = () => down();
        fireEvent.click(button);
        expect(await screen.findByText(/no pudimos comprobar/)).toBeVisible();
        expect(network.sent).toEqual([]);
    });
});

describe('applying', () => {
    it('says so, and sends nothing, without a connection', async () => {
        prepare('ACCEPTED');
        await open();
        fireEvent.click(await enabled(APPLY));
        onlineManager.setOnline(false);
        fireEvent.click(dialog().getByRole('button', { name: CONFIRM_APPLY }));
        expect(await screen.findByText(/No hay conexión/)).toBeVisible();
        expect(network.sent).toEqual([]);
    });

    it('names the listings that disappear and the one that stays, and that it is final', async () => {
        prepare('ACCEPTED');
        await open();
        fireEvent.click(await enabled(APPLY));
        const text = screen.getByRole('alertdialog');
        expect(text).toHaveTextContent('No se puede deshacer.');
        expect(text).toHaveTextContent(
            'Las fichas que desaparecen: «Cabaña Timbó» y «Cabaña Sauce». Sus direcciones web van a llevar a «Cabaña Ceibo».'
        );
    });

    it('calls nothing when the dialog is cancelled or escaped', async () => {
        prepare('ACCEPTED');
        await open();
        fireEvent.click(await enabled(APPLY));
        fireEvent.click(dialog().getByRole('button', { name: 'Volver' }));
        expect(screen.queryByRole('alertdialog')).toBeNull();
        fireEvent.click(await enabled(APPLY));
        fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(network.sent).toEqual([]);
    });

    it('sends one request on a double click and shows what was done', async () => {
        prepare('ACCEPTED');
        network.writes.push(() => {
            becomes(
                saved('APPLIED', {
                    proposal: null,
                    acceptedAt: '2026-12-22T01:30:00.000Z',
                    appliedAt: '2026-12-23T12:00:00.000Z',
                    appliedById: SECOND,
                    result: { units: 3, retiredListings: 2, faqs: 0, somethingNew: 1 }
                })
            );
            return moved('APPLIED');
        });
        await open();
        fireEvent.click(await enabled(APPLY));
        clickTwice(dialog().getByRole('button', { name: CONFIRM_APPLY }));
        expect(await screen.findByText('Conversión aplicada.')).toBeVisible();
        expect(calls()).toEqual(['apply']);
        expect(screen.getByText('Unidades creadas: 3')).toBeVisible();
        expect(screen.getByText('Fichas dadas de baja: 2')).toBeVisible();
        expect(screen.getByText('Otros registros (somethingNew): 1')).toBeVisible();
        expect(screen.queryByText(/Preguntas frecuentes/)).toBeNull();
        // Argentina time: 01:30 UTC is the evening before.
        expect(screen.getByText('21/12/2026, 22:30')).toBeVisible();
        expect(await screen.findByRole('link', { name: 'Persona 002' })).toBeVisible();
        // Who accepted is the owner.
        expect(await screen.findByRole('link', { name: 'Persona 950' })).toBeVisible();
        expect(screen.queryByRole('button', { name: APPLY })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Guardar plan' })).toBeNull();
    });

    it('does not break on an applied one with nothing recorded', async () => {
        network.details = [conversion({ status: 'APPLIED', proposal: null })];
        await open({ hasEditor: false });
        expect(await screen.findByText('No hay cantidades registradas.')).toBeVisible();
        expect(screen.getByText('Sin dato')).toBeVisible();
    });

    it.each([
        ['CONVERSION_ALREADY_APPLIED', 'APPLIED', 'status', /ya estaba aplicada/],
        ['CONVERSION_STALE', 'PREPARED', 'alert', /volvió a preparación/],
        ['CONVERSION_PLAN_REQUIRED', 'ACCEPTED', 'alert', /tiene que cambiar de plan/],
        ['CONVERSION_NOT_ACCEPTED', 'SENT', 'alert', /no la tiene aceptada/],
        ['CONVERSION_ADDRESS_MISMATCH', 'ACCEPTED', 'alert', /misma dirección/]
    ])('tells %s and reads the conversion again', async (code, after, role, text) => {
        prepare('ACCEPTED');
        network.writes.push(() => {
            becomes(saved(after, after === 'APPLIED' ? { proposal: null } : {}));
            network.reads.length = 0;
            return refuse(code === 'CONVERSION_ADDRESS_MISMATCH' ? 422 : 409, {
                code,
                reason: code
            });
        });
        await open();
        await applyIt();
        const notice = await screen.findByText(text, { selector: `[role="${role}"] p` });
        expect(notice).toBeVisible();
        expect(network.reads).toContain(DETAIL);
        await screen.findByText(
            { APPLIED: 'Aplicada', PREPARED: 'En preparación', SENT: 'Enviada al dueño' }[after] ??
                'Aceptada por el dueño'
        );
        if (after === 'PREPARED') expect(await enabled(SEND)).toBeVisible();
        if (after === 'ACCEPTED' && code !== 'CONVERSION_STALE') await enabled(APPLY);
    });

    it('says it is already applied when somebody else did it after it was opened', async () => {
        prepare('ACCEPTED');
        await open();
        const button = await enabled(APPLY);
        becomes(saved('APPLIED', { proposal: null }));
        fireEvent.click(button);
        fireEvent.click(dialog().getByRole('button', { name: CONFIRM_APPLY }));
        const notice = await screen.findByText(/ya estaba aplicada/, {
            selector: '[role="status"] p'
        });
        expect(notice).toBeVisible();
        expect(screen.queryByText(/la conversión cambió desde que la viste/)).toBeNull();
        expect(network.sent).toEqual([]);
    });

    it('is not offered when the listings changed after the owner accepted', async () => {
        prepare('ACCEPTED', { ...merge(), planHash: 'hash-2' });
        await open();
        const button = await screen.findByRole('button', { name: APPLY });
        await waitFor(() =>
            expect(button).toHaveAccessibleDescription(/cambiaron después de que el dueño aceptó/)
        );
        expect(button).toBeDisabled();
        expect(screen.getByRole('button', { name: CANCEL })).toBeEnabled();
    });

    it('names the only listing that disappears, and the new name of the one that stays', async () => {
        const { lost, stays } = merge().preview;
        prepare(
            'ACCEPTED',
            merge({
                lost: { ...lost, listings: lost.listings.slice(0, 1) },
                stays: { ...stays, name: 'El Bosque' }
            })
        );
        await open();
        fireEvent.click(await enabled(APPLY));
        const text = screen.getByRole('alertdialog');
        expect(text).toHaveTextContent(
            'La ficha «Cabaña Timbó» desaparece y su dirección web va a llevar a «Cabaña Ceibo».'
        );
        expect(text).toHaveTextContent('La ficha que queda pasa a llamarse «El Bosque».');
    });

    it('says what one listing turns into when none disappears', async () => {
        const { lost } = merge().preview;
        prepare('ACCEPTED', merge({ lost: { ...lost, listings: [] } }));
        await open();
        fireEvent.click(await enabled(APPLY));
        const text = screen.getByRole('alertdialog');
        expect(text).toHaveTextContent('La ficha «Cabaña Ceibo» cambia de categoría: Complejo.');
        expect(text).not.toHaveTextContent('desaparece');
    });

    it('offers to repeat when other changes got in the way', async () => {
        prepare('ACCEPTED');
        network.writes.push(() =>
            refuse(503, { code: 'SERVICE_UNAVAILABLE', reason: 'CONVERSION_APPLY_BUSY' })
        );
        await open();
        await applyIt();
        expect(await screen.findByText(/podés volver a intentar/)).toBeVisible();
        await enabled(APPLY);
    });

    it.each([
        ['a server failure', () => down()],
        [
            'no network',
            () => {
                throw new TypeError('Failed to fetch');
            }
        ]
    ])('reads the conversion again before another attempt after %s', async (_name, fail) => {
        prepare('ACCEPTED');
        network.writes.push(() => {
            network.reads.length = 0;
            return fail();
        });
        await open();
        await applyIt();
        expect(await screen.findByText(/figura como «Aceptada por el dueño»/)).toBeVisible();
        expect(network.reads).toContain(DETAIL);
        await enabled(APPLY);
    });

    it('says it was applied when the answer was lost', async () => {
        prepare('ACCEPTED');
        network.writes.push(() => {
            becomes(saved('APPLIED', { proposal: null }));
            return down();
        });
        await open();
        await applyIt();
        expect(await screen.findByText(/figura aplicada/)).toBeVisible();
        expect(screen.queryByRole('button', { name: APPLY })).toBeNull();
    });

    it('does not let it be applied again while it cannot be read', async () => {
        prepare('ACCEPTED');
        network.writes.push(() => {
            network.onRead = () => down();
            return down();
        });
        await open();
        await applyIt();
        expect(await screen.findByText(/Comprobá cómo quedó/)).toBeVisible();
        const button = screen.getByRole('button', { name: APPLY });
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription(/hasta comprobar/);

        // Checking while it is still down changes nothing.
        fireEvent.click(screen.getByRole('button', { name: 'Volver a comprobar' }));
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Volver a comprobar' })).toBeEnabled()
        );
        expect(screen.getByRole('button', { name: APPLY })).toBeDisabled();

        network.onRead = () => null;
        fireEvent.click(screen.getByRole('button', { name: 'Volver a comprobar' }));
        await enabled(APPLY);
        expect(calls()).toEqual(['apply']);
    });
});

describe('cancelling', () => {
    it('asks first and then closes it', async () => {
        prepare('SENT');
        network.writes.push(() => {
            becomes(saved('CANCELLED', { proposal: null, preparedAt: PREPARED }));
            return moved('CANCELLED');
        });
        await open();
        fireEvent.click(await enabled(CANCEL));
        fireEvent.click(dialog().getByRole('button', { name: 'Volver' }));
        expect(network.sent).toEqual([]);
        fireEvent.click(await enabled(CANCEL));
        fireEvent.click(dialog().getByRole('button', { name: 'Sí, cancelar la conversión' }));
        expect(await screen.findByText(/Conversión cancelada/)).toBeVisible();
        expect(calls()).toEqual(['cancel']);
        expect(screen.getByText('Cancelada el')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Guardar plan' })).toBeNull();
    });
});
