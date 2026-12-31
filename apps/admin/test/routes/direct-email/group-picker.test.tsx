/**
 * @file group-picker.test.tsx
 * HOS-3830: choosing a group in the compose form shows who it reaches, and the typed addresses
 * get nothing in that mode. Sending to the group is in `group-send-confirm.test.tsx`. The real hooks and the real Spanish texts, over a stubbed API.
 */
import { DIRECT_EMAIL_SEGMENTS } from '@repo/schemas';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/errors';
import { ComposeForm } from '@/routes/_authed/comunicacion/correos/-components/ComposeForm';
import { renderWithProviders } from '../../helpers/render-with-providers';

const BODY = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
};
const [FIRST, SECOND] = DIRECT_EMAIL_SEGMENTS;
const NOBODY_OUT = {
    deleted: 0,
    banned: 0,
    internal: 0,
    unverified: 0,
    opted_out: 0,
    bounced: 0,
    recently_mailed: 0,
    duplicate_address: 0
};

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    fetchApi
}));
vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => true }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: () => null,
    UnsavedChangesConfirmation: () => null
}));
vi.mock('@/components/newsletter/RichTextEditor', () => ({
    RichTextEditor: ({ value, onChange }: { value: unknown; onChange: (doc: unknown) => void }) => (
        <button
            type="button"
            data-testid="editor"
            data-value={JSON.stringify(value)}
            onClick={() => onChange(BODY)}
        >
            editor
        </button>
    )
}));

type Request = {
    readonly path: string;
    readonly method?: string;
    readonly body?: unknown;
    readonly schema?: { readonly parse: (value: unknown) => unknown };
};

/** Answer of each group: a value, or what to do when it is asked. */
let audiences: Record<string, () => unknown>;

function audience(overrides: Record<string, unknown> = {}) {
    return {
        recipientCount: 143,
        sample: [{ name: 'Ana Paz', email: 'ana@x.com' }],
        excluded: NOBODY_OUT,
        audienceRevision: 'a'.repeat(64),
        ...overrides
    };
}

async function answer({ path }: Request): Promise<unknown> {
    const key = /\/segments\/([^/]+)\/audience$/.exec(path)?.[1];
    if (key) return audiences[key]?.();
    if (path.endsWith('/segments')) return { segments: DIRECT_EMAIL_SEGMENTS };
    if (path.endsWith('/check-recipients')) return { suppressed: [] };
    if (path.endsWith('/preview')) return { subject: '', html: '<p>x</p>' };
    if (path.endsWith('/test-send'))
        return { sentTo: 'test@example.com', delivered: true, providerError: null };
    if (path.includes('direct-email-templates'))
        return { items: [], pagination: { page: 1, pageSize: 100, total: 0, totalPages: 0 } };
    return { messageId: 'message', results: [] };
}

const calls = (): Request[] => fetchApi.mock.calls.map(([request]) => request as Request);
const sends = () =>
    calls().filter(
        ({ path, method }) => method === 'POST' && path === '/api/v1/admin/direct-emails'
    );
const audienceCalls = () => calls().filter(({ path }) => path.endsWith('/audience'));
const sendButton = () => screen.getByRole('button', { name: 'Enviar', hidden: true });
const chooseMode = (name: 'A direcciones que escribo' | 'A un grupo') =>
    fireEvent.click(screen.getByRole('radio', { name, hidden: true }));
const chooseGroup = async (name: string) =>
    fireEvent.click(await screen.findByRole('radio', { name }));

function writeEmail() {
    fireEvent.change(screen.getByLabelText('Asunto'), { target: { value: 'Tu ficha' } });
    const recipients = screen.getByLabelText('Destinatarios');
    fireEvent.change(recipients, { target: { value: 'a@x.com' } });
    fireEvent.keyDown(recipients, { key: 'Enter' });
    fireEvent.click(screen.getByTestId('editor'));
}

beforeEach(() => {
    fetchApi.mockReset();
    fetchApi.mockImplementation(async (request: Request) => {
        const data = await answer(request);
        return { data: request.schema ? request.schema.parse(data) : { success: true, data } };
    });
    audiences = { [FIRST.key]: () => audience(), [SECOND.key]: () => audience() };
});

describe('choosing a group (HOS-3830)', () => {
    it('starts on typed addresses and asks nothing about groups', () => {
        renderWithProviders(<ComposeForm />);

        expect(screen.getByRole('radio', { name: 'A direcciones que escribo' })).toBeChecked();
        expect(calls().some(({ path }) => path.includes('/segments'))).toBe(false);
    });

    it('lists every group with who is in it, and previews only the chosen one', async () => {
        renderWithProviders(<ComposeForm />);

        chooseMode('A un grupo');

        for (const { name, description } of DIRECT_EMAIL_SEGMENTS) {
            expect(await screen.findByRole('radio', { name })).toHaveAccessibleDescription(
                description
            );
        }
        expect(screen.getByText(/^No es el newsletter\./)).toBeInTheDocument();
        expect(audienceCalls()).toHaveLength(0);

        await chooseGroup(FIRST.name);
        expect(await screen.findByText('Les llega a 143 personas')).toBeInTheDocument();
        expect(screen.getByText('Ana Paz (ana@x.com)')).toBeInTheDocument();
        expect(audienceCalls().map(({ path }) => path)).toEqual([
            `/api/v1/admin/direct-emails/segments/${FIRST.key}/audience`
        ]);
    });

    it('says how many are left out, naming only the reasons that apply', async () => {
        audiences[FIRST.key] = () =>
            audience({
                recipientCount: 1,
                sample: [{ name: null, email: 'solo@x.com' }],
                excluded: { ...NOBODY_OUT, opted_out: 5, unverified: 1, recently_mailed: 3 }
            });
        renderWithProviders(<ComposeForm />);
        chooseMode('A un grupo');
        await chooseGroup(FIRST.name);

        expect(await screen.findByText('Le llega a 1 persona')).toBeInTheDocument();
        expect(screen.getByText('solo@x.com')).toBeInTheDocument();
        expect(
            screen.getByText(
                'Quedan afuera 9: 1 con mail sin verificar, 5 dadas de baja, 3 ya recibieron un correo de grupo en los últimos 7 días.'
            )
        ).toBeInTheDocument();
    });

    it('does not mention anybody left out when nobody is', async () => {
        renderWithProviders(<ComposeForm />);
        chooseMode('A un grupo');
        await chooseGroup(FIRST.name);

        await screen.findByText('Les llega a 143 personas');
        expect(screen.queryByText(/afuera/)).not.toBeInTheDocument();
    });

    it('explains a group that reaches nobody, and does not send', async () => {
        audiences[FIRST.key] = () =>
            audience({ recipientCount: 0, sample: [], excluded: { ...NOBODY_OUT, banned: 1 } });
        renderWithProviders(<ComposeForm />);
        chooseMode('A un grupo');
        await chooseGroup(FIRST.name);

        expect(await screen.findByText(/no hay a quién enviarle/)).toBeInTheDocument();
        expect(screen.getByText('Queda afuera 1: 1 con la cuenta bloqueada.')).toBeInTheDocument();
        expect(sendButton()).toBeDisabled();
    });

    it('never shows the numbers of the previous group, loading or failed', async () => {
        let fail: (error: Error) => void = () => undefined;
        audiences[SECOND.key] = () =>
            new Promise((_resolve, reject) => {
                fail = reject;
            });
        renderWithProviders(<ComposeForm />);
        chooseMode('A un grupo');
        await chooseGroup(FIRST.name);
        await screen.findByText('Les llega a 143 personas');

        await chooseGroup(SECOND.name);
        expect(await screen.findByText(/^Calculando/)).toBeInTheDocument();
        expect(screen.queryByText('Les llega a 143 personas')).not.toBeInTheDocument();

        fail(new ApiError('boom', { status: 500 }));
        expect(await screen.findByText(/^Sin datos:/)).toBeInTheDocument();
        expect(screen.queryByText('Les llega a 143 personas')).not.toBeInTheDocument();
        expect(screen.queryByText('Ana Paz (ana@x.com)')).not.toBeInTheDocument();
        expect(sendButton()).toBeDisabled();
    });

    it('hides the numbers while the same group is counted again', async () => {
        const { queryClient } = renderWithProviders(<ComposeForm />);
        chooseMode('A un grupo');
        await chooseGroup(FIRST.name);
        await screen.findByText('Les llega a 143 personas');

        audiences[FIRST.key] = () => new Promise(() => undefined);
        act(() => void queryClient.invalidateQueries({ queryKey: ['direct-emails', 'audience'] }));

        expect(await screen.findByText(/^Calculando/)).toBeInTheDocument();
        expect(screen.queryByText('Les llega a 143 personas')).not.toBeInTheDocument();
    });

    it('drops the old numbers when coming back to a group that now fails', async () => {
        renderWithProviders(<ComposeForm />);
        chooseMode('A un grupo');
        await chooseGroup(FIRST.name);
        await screen.findByText('Les llega a 143 personas');
        await chooseGroup(SECOND.name);
        await screen.findByText('Les llega a 143 personas');

        audiences[FIRST.key] = () => Promise.reject(new ApiError('boom', { status: 500 }));
        await chooseGroup(FIRST.name);

        expect(await screen.findByText(/^Sin datos:/)).toBeInTheDocument();
        expect(screen.queryByText('Les llega a 143 personas')).not.toBeInTheDocument();
    });
});

describe('the typed addresses in group mode (HOS-3830)', () => {
    it('keeps the text and the addresses when the mode changes', async () => {
        renderWithProviders(<ComposeForm />);
        writeEmail();
        fireEvent.change(screen.getByLabelText('Destinatarios'), { target: { value: 'b@x' } });

        chooseMode('A un grupo');
        expect(screen.getByLabelText('Asunto')).toHaveValue('Tu ficha');
        expect(screen.getByTestId('editor')).toHaveAttribute('data-value', JSON.stringify(BODY));
        expect(screen.getByTestId('recipient-chip')).not.toBeVisible();

        chooseMode('A direcciones que escribo');
        expect(screen.getByLabelText('Asunto')).toHaveValue('Tu ficha');
        expect(screen.getByTestId('editor')).toHaveAttribute('data-value', JSON.stringify(BODY));
        expect(screen.getByTestId('recipient-chip')).toHaveTextContent('a@x.com');
        expect(screen.getByLabelText('Destinatarios')).toHaveValue('b@x');
        expect(sendButton()).toBeEnabled();
    });

    it('cannot send until a group is chosen, and then never to the addresses', async () => {
        renderWithProviders(<ComposeForm />);
        writeEmail();
        expect(sendButton()).toBeEnabled();

        chooseMode('A un grupo');
        expect(sendButton()).toBeDisabled();
        await chooseGroup(FIRST.name);
        await screen.findByText('Les llega a 143 personas');

        fireEvent.keyDown(screen.getByLabelText('Asunto'), { key: 'Enter' });
        fireEvent.click(sendButton());
        expect(await screen.findByText('¿Enviar a este grupo?')).toBeInTheDocument();
        expect(screen.queryByTestId('send-confirm-recipients')).not.toBeInTheDocument();
        expect(sends()).toHaveLength(0);
    });

    it('closes a confirmation opened for the addresses, and does not bring it back', async () => {
        renderWithProviders(<ComposeForm />);
        writeEmail();
        fireEvent.click(sendButton());
        const confirm = await screen.findByRole('button', { name: 'Enviar ahora' });

        chooseMode('A un grupo');
        fireEvent.click(confirm);

        await waitFor(() =>
            expect(screen.queryByTestId('send-confirm-recipients')).not.toBeInTheDocument()
        );
        chooseMode('A direcciones que escribo');
        expect(screen.queryByTestId('send-confirm-recipients')).not.toBeInTheDocument();
        expect(sends()).toHaveLength(0);
    });

    it('does not retry a failed send to the addresses after choosing a group', async () => {
        const original = fetchApi.getMockImplementation();
        fetchApi.mockImplementation(async (request: Request) => {
            if (request.path === '/api/v1/admin/direct-emails')
                throw new ApiError('timeout', { status: 504 });
            return original?.(request);
        });
        renderWithProviders(<ComposeForm />);
        writeEmail();
        fireEvent.click(sendButton());
        fireEvent.click(await screen.findByRole('button', { name: 'Enviar ahora' }));
        await waitFor(() => expect(sends()).toHaveLength(1));
        await waitFor(() => expect(sendButton()).toBeEnabled());

        chooseMode('A un grupo');
        fireEvent.click(sendButton());

        expect(sendButton()).toBeDisabled();
        expect(sends()).toHaveLength(1);
    });

    it('still previews and sends a test in group mode', async () => {
        renderWithProviders(<ComposeForm />);
        writeEmail();
        chooseMode('A un grupo');

        expect(
            await screen.findByTitle('Vista previa del correo tal como lo recibe el destinatario')
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Enviar prueba' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: 'Enviar prueba' }));

        await waitFor(() =>
            expect(calls().filter(({ path }) => path.endsWith('/test-send'))).toHaveLength(1)
        );
        expect(sends()).toHaveLength(0);
    });
});
