/** The wizard replacing the pending offer of one agreement, over its real reads and writes. */
import {
    type AdminAgreementDetailResponse,
    type AdminAgreementEligibilityResponse,
    AGREEMENT_DEFAULTS,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementOfferReplaceScreen } from '@/features/billing-agreements/components/wizard/AgreementReplacementScreen';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { agreementDetail } from './detail-fixture';
import { PLAN, privatePlan, VERSION } from './private-plan-fixture';
import { eligibility, next } from './wizard-harness';

vi.unmock('@/hooks/use-translations');
const state = vi.hoisted(() => ({
    permissions: [] as string[],
    dirty: (): boolean => false,
    http: vi.fn(),
    navigate: vi.fn()
}));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: state.http }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ user: { id: 'staff' } }) }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => state.navigate,
    Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>
}));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        state.dirty = isDirty;
        return null;
    }
}));
vi.mock('@/hooks/use-platform-setting', () => ({
    usePlatformSetting: ({ key }: { key: string }) => ({
        data: {
            row: {
                value:
                    key === 'billing.agreementDefaults'
                        ? AGREEMENT_DEFAULTS
                        : { text: 'Test account 42' }
            }
        },
        refetch: vi.fn()
    })
}));

const ID = '11111111-1111-4111-8111-111111111111';
const NEW_VERSION_ID = '99999999-9999-4999-8999-999999999999';

function offeredDetail(): AdminAgreementDetailResponse {
    const detail = agreementDetail();
    const [version] = detail.versions;
    if (!version) throw new Error('The fixture has no version');
    version.lines = [
        {
            vertical: VerticalEnum.PARTNER,
            planId: PLAN,
            planVersionId: VERSION,
            planName: 'Plan negociado',
            complements: []
        }
    ];
    return detail;
}

const reply = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
const refuse = (status: number, reason: string) =>
    new Response(JSON.stringify({ error: { message: 'refused', reason } }), { status });
const published = () =>
    reply({ versionId: NEW_VERSION_ID, changeKind: 'INITIAL', applied: true, status: 'OFFERED' });

const server: {
    detail: AdminAgreementDetailResponse;
    readFails: boolean;
    warnings: AdminAgreementEligibilityResponse['warnings'];
    publish: () => Response | Promise<Response>;
} = { detail: offeredDetail(), readFails: false, warnings: [], publish: published };

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    state.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
    state.navigate.mockReset();
    server.detail = offeredDetail();
    server.readFails = false;
    server.warnings = [];
    server.publish = published;
    state.http.mockReset();
    state.http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
        if (url.endsWith('/eligibility'))
            return reply({ ...eligibility, warnings: server.warnings });
        if (url.includes('/private-plans')) {
            const vertical = new URL(url).searchParams.get('vertical') ?? VerticalEnum.PARTNER;
            return reply({ plans: [{ ...privatePlan, vertical }] });
        }
        if (url.endsWith(`/agreements/${ID}/versions/preview`))
            return reply({ valid: true, problems: [], blocking: [], warnings: [] });
        if (url.endsWith(`/agreements/${ID}/versions`) && init.method === 'POST')
            return server.publish();
        if (url.endsWith(`/agreements/${ID}`)) {
            if (server.readFails) throw new TypeError('Failed to fetch');
            return reply(server.detail);
        }
        throw new Error(`Unexpected request: ${url}`);
    });
});

const show = () => renderWithProviders(<AgreementOfferReplaceScreen agreementId={ID} />);
const calls = (suffix: string) =>
    state.http.mock.calls.filter(
        ([input]) => input.url.endsWith(suffix) && input.init.method === 'POST'
    );
const publications = () => calls('/versions');
const replaceButton = () => screen.getByRole('button', { name: 'Reemplazar oferta' });

async function toReview() {
    await waitFor(() => expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION));
    await next();
    await next();
    await next();
    await screen.findByRole('button', { name: 'Reemplazar oferta' });
}
async function confirmReplacement() {
    await waitFor(() => expect(screen.getByLabelText(/confirmo el reemplazo/)).not.toBeDisabled());
    fireEvent.click(screen.getByLabelText(/confirmo el reemplazo/));
    await waitFor(() => expect(replaceButton()).toBeEnabled());
    fireEvent.click(replaceButton());
}

describe('AgreementWizard replacing an offer', () => {
    it('starts at the verticals with the offer terms and a fixed customer', async () => {
        show();

        await waitFor(() => expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION));
        expect(screen.getByText('Cliente: Client')).toBeInTheDocument();
        expect(screen.getByText('Nombre comercial: Example agreement')).toBeInTheDocument();
        expect(screen.getByText('Volver al detalle del acuerdo')).toBeInTheDocument();
        expect(screen.queryByLabelText('Nombre comercial')).toBeNull();
        expect(screen.queryByLabelText('Buscá por correo o nombre')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Anterior' })).toBeNull();
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
        expect(state.dirty()).toBe(false);
        await next();
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Photo session');
        await next();
        expect(screen.getByLabelText('Importe en pesos enteros')).toHaveValue('100');
    });

    it('adds no Partner line to an offer that has none', async () => {
        const detail = offeredDetail();
        const line = detail.versions[0]?.lines[0];
        if (line) line.vertical = VerticalEnum.VENUE;
        server.detail = detail;
        show();

        await waitFor(() => expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION));
        expect(screen.getAllByLabelText('Elegí un plan')).toHaveLength(1);
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
        await next();
        await next();
        await next();
        await screen.findByRole('button', { name: 'Reemplazar oferta' });
        await confirmReplacement();
        await waitFor(() => expect(publications()).toHaveLength(1));
        const body = JSON.parse(publications()[0]?.[0].init.body);
        expect(body.lines).toEqual([{ vertical: 'venue', planVersionId: VERSION }]);
    });

    it('previews and publishes on the same agreement, without customer data', async () => {
        show();
        await waitFor(() => expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION));
        await next();
        fireEvent.change(screen.getByLabelText('Beneficio 1'), { target: { value: 'Video' } });
        expect(state.dirty()).toBe(true);
        await next();
        await next();
        await screen.findByRole('button', { name: 'Reemplazar oferta' });
        expect(publications()).toHaveLength(0);

        await confirmReplacement();

        await waitFor(() =>
            expect(state.navigate).toHaveBeenCalledWith({
                to: '/clientes/acuerdos/$agreementId',
                params: { agreementId: ID }
            })
        );
        const body = JSON.parse(publications()[0]?.[0].init.body);
        expect(body).toMatchObject({ items: ['Video'], amountMinor: 10000, paymentMethod: 'CARD' });
        expect(body).not.toHaveProperty('customer');
        expect(body).not.toHaveProperty('tradeName');
        expect(body.replacingVersionId).toBe(offeredDetail().versions[0]?.versionId);
        expect(calls('/versions/preview')).toHaveLength(1);
        expect(calls('/agreements')).toHaveLength(0);
        expect(publications()).toHaveLength(1);
        expect(state.dirty()).toBe(false);
    });

    it('sends once while the replacement is travelling', async () => {
        server.publish = () => new Promise(() => undefined);
        show();
        await toReview();
        await confirmReplacement();
        const button = await screen.findByRole('button', { name: 'Reemplazando…' });

        fireEvent.click(button);

        expect(button).toBeDisabled();
        await waitFor(() => expect(publications()).toHaveLength(1));
    });

    it.each([
        ['AGREEMENT_PAYER_AUTHORIZING', 409, /autorizando el pago/],
        ['PREVIOUS_ATTEMPT_IN_PROGRESS', 409, /procesando el intento anterior/],
        ['ADMINISTRATIVE_ACTION_FORBIDDEN', 403, /acuerdo propio/]
    ] as const)('shows the %s refusal and keeps what was loaded', async (reason, status, text) => {
        server.publish = () => refuse(status, reason);
        show();
        await waitFor(() => expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION));
        await next();
        fireEvent.change(screen.getByLabelText('Beneficio 1'), { target: { value: 'Video' } });
        await next();
        await next();
        await screen.findByRole('button', { name: 'Reemplazar oferta' });

        await confirmReplacement();

        expect(await screen.findByText(text)).toBeInTheDocument();
        expect(state.navigate).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Video');
    });

    it.each([
        ['ACTIVE', null, /ya activó el acuerdo/],
        ['WITHDRAWN', 'OFFER_EXPIRED', /La oferta venció/],
        ['WITHDRAWN', null, /La oferta se retiró/],
        ['ENDED', null, /El acuerdo terminó/]
    ] as const)('does not open over a %s agreement', async (status, endReason, text) => {
        server.detail = { ...offeredDetail(), status, endReason };
        show();

        expect(await screen.findByText(text)).toBeInTheDocument();
        expect(screen.getByText('Volver al detalle del acuerdo')).toBeInTheDocument();
        expect(screen.queryByLabelText('Elegí un plan')).toBeNull();
    });

    it('sends nothing when the offer expired while it was being edited', async () => {
        show();
        await toReview();
        server.detail = { ...offeredDetail(), status: 'WITHDRAWN', endReason: 'OFFER_EXPIRED' };

        await confirmReplacement();

        expect(await screen.findByText(/La oferta venció/)).toBeInTheDocument();
        expect(publications()).toHaveLength(0);
    });

    it('sends nothing when another version took the place of the opened one', async () => {
        show();
        await toReview();
        const detail = offeredDetail();
        const [version] = detail.versions;
        if (version) version.versionId = NEW_VERSION_ID;
        server.detail = detail;

        await confirmReplacement();

        expect(await screen.findByText(/hay una versión distinta/)).toBeInTheDocument();
        expect(publications()).toHaveLength(0);
    });

    it('sends nothing when the agreement cannot be read first', async () => {
        show();
        await toReview();
        server.readFails = true;

        await confirmReplacement();

        expect(await screen.findByText(/así que no enviamos nada/)).toBeInTheDocument();
        expect(publications()).toHaveLength(0);
    });

    it('says that the offer was paid when the refusal comes from that', async () => {
        server.publish = () => {
            server.detail = { ...offeredDetail(), status: 'ACTIVE' };
            return refuse(409, 'AGREEMENT_VERSION_NOT_OFFERED');
        };
        show();
        await toReview();

        await confirmReplacement();

        expect(await screen.findByText(/ya activó el acuerdo/)).toBeInTheDocument();
    });

    it('says the offer changed when the server refuses the named one, keeping what was loaded', async () => {
        server.publish = () => {
            const detail = offeredDetail();
            const [version] = detail.versions;
            if (version) version.versionId = NEW_VERSION_ID;
            server.detail = detail;
            return refuse(409, 'AGREEMENT_VERSION_NOT_OFFERED');
        };
        show();
        await toReview();

        await confirmReplacement();

        expect(await screen.findByText(/hay una versión distinta/)).toBeInTheDocument();
        expect(screen.getByText('Photo session')).toBeInTheDocument();
        expect(replaceButton()).toBeDisabled();
        expect(state.navigate).not.toHaveBeenCalled();
    });

    it('offers to repeat a lost request only after reading the agreement', async () => {
        server.publish = () => {
            server.readFails = true;
            throw new TypeError('Failed to fetch');
        };
        show();
        await toReview();
        await confirmReplacement();

        expect(await screen.findByText(/No pudimos confirmar si/)).toBeInTheDocument();
        expect(replaceButton()).toBeDisabled();

        server.readFails = false;
        fireEvent.click(screen.getByRole('button', { name: 'Consultar el acuerdo' }));

        expect(await screen.findByText(/sigue siendo la anterior/)).toBeInTheDocument();
        await waitFor(() => expect(replaceButton()).toBeEnabled());
        expect(publications()).toHaveLength(1);
    });

    it('treats a server failure as a lost answer, not as a refusal', async () => {
        server.publish = () => refuse(500, 'INTERNAL');
        show();
        await toReview();

        await confirmReplacement();

        expect(await screen.findByText(/sigue siendo la anterior/)).toBeInTheDocument();
        await waitFor(() => expect(replaceButton()).toBeEnabled());
    });

    it('finds out that a failed request had replaced the offer', async () => {
        server.publish = () => {
            const detail = offeredDetail();
            const [version] = detail.versions;
            if (version) version.versionId = NEW_VERSION_ID;
            server.detail = detail;
            return refuse(500, 'INTERNAL');
        };
        show();
        await toReview();

        await confirmReplacement();

        expect(await screen.findByText(/hay una versión distinta/)).toBeInTheDocument();
    });

    it.each([
        ['AGREEMENT', 0],
        ['CARD', 1]
    ])('warns about a live %s title only when it is not the offer own', async (method, times) => {
        server.warnings = [
            {
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                serviceEndsAt: null,
                row: {
                    kind: 'SUBSCRIPTION',
                    id: PLAN,
                    vertical: VerticalEnum.PARTNER,
                    status: 'ACTIVE',
                    paymentMethod: method
                }
            }
        ];
        show();

        await waitFor(() => expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION));
        expect(
            screen.queryAllByText('Servicios que hay que resolver antes de activar')
        ).toHaveLength(times);
    });

    it('reads nothing without the agreement permission', () => {
        state.permissions = [];
        show();

        expect(state.http).not.toHaveBeenCalled();
    });
});
