/**
 * @file group-send-confirm.test.tsx
 * HOS-3832 (AC-F7b-16.3, 16.4, 16.6): confirming a direct email to a group by typing how many
 * people get it. The real form, hooks and Spanish texts, over a stubbed API.
 */
import { DIRECT_EMAIL_SEGMENTS, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { ComposeForm } from '@/routes/_authed/comunicacion/correos/-components/ComposeForm';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { BODY, changed, group, MESSAGE_ID, NEW, OLD, refusal } from './group-send-confirm.fixtures';

const [FIRST, SECOND] = DIRECT_EMAIL_SEGMENTS;
const mocks = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    navigate: vi.fn(),
    permissions: new Set<string>(),
    isDirty: undefined as undefined | (() => boolean)
}));
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchApi: mocks.fetchApi
}));
vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasPermission: (permission: string) => mocks.permissions.has(permission)
}));
vi.mock('@/components/shared/UnsavedChangesGuard', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        mocks.isDirty = isDirty;
        return null;
    }
}));
vi.mock('@/components/newsletter/RichTextEditor', () => ({
    RichTextEditor: ({ onChange }: { onChange: (doc: unknown) => void }) => (
        <button
            type="button"
            data-testid="editor"
            onClick={() => onChange(BODY)}
        >
            editor
        </button>
    )
}));

type Request = {
    readonly path: string;
    readonly method?: string;
    readonly body?: Record<string, unknown>;
    readonly schema?: { readonly parse: (value: unknown) => unknown };
};

/** What the preview and the send answer next. */
let audience: () => unknown;
let send: () => unknown;

async function answer({ path }: Request): Promise<unknown> {
    if (path.endsWith('/audience')) return audience();
    if (path.endsWith('/segments')) return { segments: DIRECT_EMAIL_SEGMENTS };
    if (path.endsWith('/check-recipients')) return { suppressed: [] };
    if (path.endsWith('/preview')) return { subject: '', html: '<p>x</p>' };
    if (path.includes('direct-email-templates'))
        return { items: [], pagination: { page: 1, pageSize: 100, total: 0, totalPages: 0 } };
    return send();
}

const calls = () => mocks.fetchApi.mock.calls.map(([request]) => request as Request);
/** Every request that could send something, to a group or to addresses. */
const sends = () =>
    calls().filter(
        ({ path, method }) => method === 'POST' && /\/direct-emails(\/group)?$/.test(path)
    );
const audienceCalls = () => calls().filter(({ path }) => path.endsWith('/audience'));
const sendButton = () => screen.getByRole('button', { name: 'Enviar', hidden: true });
const dialog = () => screen.getByRole('dialog', { hidden: true });
const confirmButton = () =>
    within(dialog()).getByRole('button', {
        name: /^(Enviar al grupo|Enviando\.\.\.)$/,
        hidden: true
    });
const countField = () => within(dialog()).findByLabelText(/^Escribí \d+ para confirmar$/);
const type = async (value: string) => fireEvent.change(await countField(), { target: { value } });
const chooseGroup = async (name: string) =>
    fireEvent.click(await screen.findByRole('radio', { name }));

/** The form, written, in group mode, with a group chosen. */
async function renderForm() {
    const view = renderWithProviders(<ComposeForm />);
    fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Tu ficha' } });
    const recipients = screen.getByLabelText('Destinatarios');
    fireEvent.change(recipients, { target: { value: 'escrita@x.com' } });
    fireEvent.keyDown(recipients, { key: 'Enter' });
    fireEvent.click(screen.getByTestId('editor'));
    fireEvent.click(screen.getByRole('radio', { name: 'A un grupo' }));
    await chooseGroup(FIRST.name);
    return view;
}

/** The same, with the confirmation open and its own reading of the group on screen. */
async function openConfirm() {
    const view = await renderForm();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    fireEvent.click(sendButton());
    await countField();
    return view;
}

beforeEach(() => {
    mocks.fetchApi.mockReset();
    mocks.navigate.mockReset();
    mocks.permissions = new Set([
        PermissionEnum.DIRECT_EMAIL_VIEW,
        PermissionEnum.DIRECT_EMAIL_SEND
    ]);
    audience = () => group(143);
    send = () => ({ messageId: MESSAGE_ID, total: 143 });
    mocks.fetchApi.mockImplementation(async (request: Request) => {
        const data = await answer(request);
        return { data: request.schema ? request.schema.parse(data) : { success: true, data } };
    });
});

describe('what the confirmation asks (HOS-3832)', () => {
    it('says what goes to whom and how long it takes', async () => {
        await openConfirm();

        expect(dialog()).toHaveTextContent(
            `Vas a mandarle «Tu ficha» a 143 personas del grupo «${FIRST.name}». Tarda unos 3 minutos.`
        );
        expect(within(dialog()).getByLabelText('Escribí 143 para confirmar')).toHaveValue('');
        expect(confirmButton()).toBeDisabled();
    });

    it('says it in singular', async () => {
        audience = () => group(1);
        await openConfirm();

        expect(dialog()).toHaveTextContent(
            `a 1 persona del grupo «${FIRST.name}». Tarda cerca de 1 minuto.`
        );
    });

    it('is enabled only by the exact count', async () => {
        await openConfirm();

        for (const wrong of ['142', '143,0', '1 43', '0143']) {
            await type(wrong);
            expect(confirmButton()).toBeDisabled();
            fireEvent.submit(await countField());
        }
        expect(sends()).toHaveLength(0);
        await type('143');
        expect(confirmButton()).toBeEnabled();
    });

    it('is about a reading made when it opens, not the one behind', async () => {
        await renderForm();
        await waitFor(() => expect(sendButton()).toBeEnabled());
        let resolve: (value: unknown) => void = () => undefined;
        audience = () =>
            new Promise((done) => {
                resolve = done;
            });

        fireEvent.click(sendButton());

        expect(await screen.findByText('¿Enviar a este grupo?')).toBeInTheDocument();
        expect(within(dialog()).queryByLabelText(/^Escribí/)).not.toBeInTheDocument();
        expect(confirmButton()).toBeDisabled();
        await waitFor(() => expect(audienceCalls()).toHaveLength(2));
        await act(async () => resolve(group(150, NEW)));
        await type('150');
        fireEvent.click(confirmButton());

        await waitFor(() => expect(sends()).toHaveLength(1));
        expect(sends()[0]?.body).toMatchObject({ expectedCount: 150, audienceRevision: NEW });
    });

    it('cannot be confirmed when that reading fails', async () => {
        await renderForm();
        await waitFor(() => expect(sendButton()).toBeEnabled());
        audience = () => Promise.reject(new ApiError('boom', { status: 500 }));

        fireEvent.click(sendButton());

        expect(
            await within(await screen.findByRole('dialog')).findByText(/^Sin datos:/)
        ).toBeInTheDocument();
        expect(confirmButton()).toBeDisabled();
        expect(within(dialog()).queryByLabelText(/^Escribí/)).not.toBeInTheDocument();
    });

    it('forgets what was typed when the group is counted again, even with the same count', async () => {
        const { queryClient } = await openConfirm();
        await type('143');
        const before = audienceCalls().length;

        await act(async () => {
            await queryClient.invalidateQueries({ queryKey: ['direct-emails', 'audience'] });
        });

        expect(audienceCalls()).toHaveLength(before + 1);
        expect(await countField()).toHaveValue('');
        expect(confirmButton()).toBeDisabled();
    });

    it('forgets what was typed when it closes or the group changes', async () => {
        await openConfirm();
        await type('143');
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancelar' }));
        // Something was typed: it asks before dropping it.
        fireEvent.click(
            within(await screen.findByRole('alertdialog')).getAllByRole('button')[1] as HTMLElement
        );
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        await chooseGroup(SECOND.name);
        await waitFor(() => expect(sendButton()).toBeEnabled());
        fireEvent.click(sendButton());

        expect(await countField()).toHaveValue('');
        expect(dialog()).toHaveTextContent(`«${SECOND.name}»`);
        expect(sends()).toHaveLength(0);
    });

    it('does not open with an incomplete email', async () => {
        await renderForm();
        await waitFor(() => expect(sendButton()).toBeEnabled());
        fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: ' ' } });
        fireEvent.click(sendButton());

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByLabelText('Asunto')).toHaveAttribute('aria-invalid', 'true');
    });
});

describe('who can send, and to how many (HOS-3832)', () => {
    it.each([
        [2001, /^El tope de personas por envío es de 2\.000\.$/],
        [0, /no hay a quién enviarle/]
    ])('keeps the button off for a group of %i people, and says why', async (people, text) => {
        audience = () => group(people);
        await renderForm();

        expect(await screen.findByText(text)).toBeInTheDocument();
        expect(sendButton()).toBeDisabled();
    });

    it('says nothing about the limit at exactly 2000', async () => {
        audience = () => group(2000);
        await renderForm();

        await waitFor(() => expect(sendButton()).toBeEnabled());
        expect(screen.queryByText(/El tope de personas/)).not.toBeInTheDocument();
    });

    it('keeps the button off without DIRECT_EMAIL_SEND', async () => {
        mocks.permissions = new Set([PermissionEnum.DIRECT_EMAIL_VIEW]);
        await renderForm();
        await screen.findByText('Les llega a 143 personas');

        expect(sendButton()).toBeDisabled();
    });
});

describe('sending (HOS-3832)', () => {
    it('sends to the group only, once, and goes to its progress', async () => {
        const dirtyWhenLeaving: (boolean | undefined)[] = [];
        mocks.navigate.mockImplementation(() => dirtyWhenLeaving.push(mocks.isDirty?.()));
        await openConfirm();
        await type('143');
        expect(mocks.isDirty?.()).toBe(true);
        fireEvent.click(confirmButton());

        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
        expect(mocks.navigate).toHaveBeenCalledWith({
            to: '/comunicacion/correos/$messageId',
            params: { messageId: MESSAGE_ID },
            replace: true
        });
        expect(dirtyWhenLeaving).toEqual([false]);
        expect(sends()).toHaveLength(1);
        expect(sends()[0]).toMatchObject({
            path: '/api/v1/admin/direct-emails/group',
            body: {
                segment: FIRST.key,
                subject: 'Tu ficha',
                bodyJson: BODY,
                expectedCount: 143,
                audienceRevision: OLD
            }
        });
        expect(JSON.stringify(sends())).not.toContain('escrita@x.com');

        // The form is still there until the screen changes: it cannot send again.
        fireEvent.click(confirmButton());
        fireEvent.submit(await countField());
        expect(confirmButton()).toBeDisabled();
        expect(sendButton()).toBeDisabled();
        expect(sends()).toHaveLength(1);
    });

    it('refreshes the history', async () => {
        const { queryClient } = await openConfirm();
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
        await type('143');
        fireEvent.click(confirmButton());

        await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['direct-emails', 'list'] });
    });

    it('takes a double click as one, and does not close half way', async () => {
        send = () => new Promise(() => undefined);
        await openConfirm();
        await type('143');
        const field = await countField();
        // Both before React renders the pending state.
        act(() => {
            fireEvent.submit(field);
            fireEvent.submit(field);
        });

        await waitFor(() => expect(sends()).toHaveLength(1));
        await waitFor(() => expect(confirmButton()).toBeDisabled());
        expect(within(dialog()).getByRole('button', { name: 'Cancelar' })).toBeDisabled();
        fireEvent.keyDown(dialog(), { key: 'Escape' });
        fireEvent.click(within(dialog()).getByRole('button', { name: /^(Close|Cerrar)$/ }));
        expect(dialog()).toBeInTheDocument();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(
            screen.getByRole('radio', { name: 'A direcciones que escribo', hidden: true })
        ).toBeDisabled();
        expect(screen.getByRole('radio', { name: SECOND.name, hidden: true })).toBeDisabled();
        expect(sends()).toHaveLength(1);
    });
});

describe('when the group changed (HOS-3832)', () => {
    it.each([
        ['with the new numbers in the answer', true],
        ['without them', false]
    ])('reads it again and asks for the new count, %s', async (_case, withDetails) => {
        await openConfirm();
        await type('143');
        send = () => Promise.reject(changed(150, withDetails));
        audience = () => group(150, NEW, 'Luz Sosa');
        fireEvent.click(confirmButton());

        expect(await within(dialog()).findByText('Luz Sosa (ana@x.com)')).toBeInTheDocument();
        expect(await countField()).toHaveValue('');
        expect(within(dialog()).getByRole('alert')).toHaveTextContent(
            'Confirmaste 143 y ahora hay 150 personas.'
        );
        expect(confirmButton()).toBeDisabled();
        expect(mocks.navigate).not.toHaveBeenCalled();

        send = () => ({ messageId: MESSAGE_ID, total: 150 });
        await type('143');
        expect(confirmButton()).toBeDisabled();
        await type('150');
        fireEvent.click(confirmButton());
        await waitFor(() => expect(sends()).toHaveLength(2));
        expect(sends()[1]?.body).toMatchObject({ expectedCount: 150, audienceRevision: NEW });
        expect(sends()[1]?.body?.idempotencyKey).toBe(sends()[0]?.body?.idempotencyKey);
    });

    it('explains the same count with other people, and asks again', async () => {
        await openConfirm();
        await type('143');
        send = () => Promise.reject(changed(143));
        audience = () => group(143, NEW, 'Luz Sosa');
        fireEvent.click(confirmButton());

        expect(await within(dialog()).findByText('Luz Sosa (ana@x.com)')).toBeInTheDocument();
        expect(within(dialog()).getByRole('alert')).toHaveTextContent(
            'Siguen siendo 143 personas, pero no son las mismas.'
        );
        expect(await countField()).toHaveValue('');
        expect(confirmButton()).toBeDisabled();
    });

    it('shows the new count at once, but cannot be confirmed until the reading arrives', async () => {
        await openConfirm();
        await type('143');
        send = () => Promise.reject(changed(150));
        audience = () => new Promise(() => undefined);
        fireEvent.click(confirmButton());

        expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
            'ahora hay 150 personas'
        );
        expect(within(dialog()).queryByLabelText(/^Escribí/)).not.toBeInTheDocument();
        expect(confirmButton()).toBeDisabled();
    });
});

describe('other failures (HOS-3832)', () => {
    it.each([
        ['a network failure', () => new TypeError('Failed to fetch')],
        ['a timeout', () => refusal({ status: 504, code: 'SERVICE_ERROR' })]
    ])('repeats the same request after %s', async (_case, error) => {
        await openConfirm();
        await type('143');
        send = () => Promise.reject(error());
        fireEvent.click(confirmButton());
        expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
            'No sabemos si el envío quedó en cola.'
        );

        send = () => ({ messageId: MESSAGE_ID, total: 143 });
        fireEvent.click(confirmButton());
        await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(1));
        expect(sends()).toHaveLength(2);
        expect(sends()[1]?.body).toEqual(sends()[0]?.body);
    });

    it('keeps the key when the content changes after a lost answer', async () => {
        await openConfirm();
        await type('143');
        send = () => Promise.reject(new TypeError('Failed to fetch'));
        fireEvent.click(confirmButton());
        await within(dialog()).findByRole('alert');
        fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancelar' }));
        fireEvent.click(
            within(await screen.findByRole('alertdialog')).getAllByRole('button')[1] as HTMLElement
        );
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Otro asunto' } });
        send = () =>
            Promise.reject(
                refusal({ status: 409, reason: 'DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT' })
            );
        fireEvent.click(sendButton());
        await type('143');
        fireEvent.click(confirmButton());

        expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
            'Este formulario ya mandó un correo con otro contenido'
        );
        expect(sends()[1]?.body).toMatchObject({
            subject: 'Otro asunto',
            idempotencyKey: sends()[0]?.body?.idempotencyKey
        });
    });

    it.each([
        [409, 'DIRECT_EMAIL_GROUP_IN_PROGRESS', 'ya hay otro envío a un grupo en curso'],
        [422, 'DIRECT_EMAIL_GROUP_EMPTY', 'ya no hay a quién escribirle'],
        [
            422,
            'DIRECT_EMAIL_GROUP_TOO_LARGE',
            'pasó el tope de personas por envío, que es de 2.000'
        ],
        [403, 'DIRECT_EMAIL_PERMISSION_DENIED', 'No tenés permiso'],
        [400, 'DIRECT_EMAIL_SENDER_EMAIL_MISSING', 'no tiene un email asociado'],
        [429, 'RATE_LIMIT_EXCEEDED', 'hubo muchos intentos seguidos'],
        [503, 'ADMIN_AUDIT_UNAVAILABLE', 'No se mandó nada. Probá de nuevo en un rato.'],
        [409, 'SOMETHING_NOBODY_KNOWS', 'No se mandó nada. Probá de nuevo en un rato.'],
        [500, 'SOMETHING_NOBODY_KNOWS', 'No sabemos si el envío quedó en cola.']
    ])('explains %i %s without its code', async (status, reason, text) => {
        await openConfirm();
        await type('143');
        send = () => Promise.reject(refusal({ status, reason }));
        fireEvent.click(confirmButton());

        expect(await within(dialog()).findByRole('alert')).toHaveTextContent(text);
        expect(document.body).not.toHaveTextContent(reason);
        expect(document.body).not.toHaveTextContent('raw message');
        expect(mocks.navigate).not.toHaveBeenCalled();
    });

    it.each([
        'DIRECT_EMAIL_GROUP_EMPTY',
        'DIRECT_EMAIL_GROUP_TOO_LARGE'
    ])('reads the group again after %s', async (reason) => {
        await openConfirm();
        await type('143');
        const before = audienceCalls().length;
        audience = () => group(reason.endsWith('EMPTY') ? 0 : 2001, NEW);
        send = () => Promise.reject(refusal({ status: 422, reason }));
        fireEvent.click(confirmButton());

        await waitFor(() => expect(audienceCalls()).toHaveLength(before + 1));
        await waitFor(() =>
            expect(within(dialog()).queryByLabelText(/^Escribí/)).not.toBeInTheDocument()
        );
        expect(confirmButton()).toBeDisabled();
    });
});
