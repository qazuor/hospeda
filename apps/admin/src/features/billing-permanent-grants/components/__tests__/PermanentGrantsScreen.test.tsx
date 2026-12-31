import es from '@repo/i18n/locales/es/admin-billing.json';
import common from '@repo/i18n/locales/es/admin-common.json';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { plainText, VISIBLE_UUID } from '../../../../../test/helpers/payment-entity-ref';
import { BENEFICIARY_REF, GRANT_PLAN_REF } from '../../../../../test/helpers/permanent-grant-refs';
import { PermanentGrantsScreen } from '../PermanentGrantsScreen';

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const grantId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const planId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const versionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const preview = {
    beneficiary: BENEFICIARY_REF,
    plans: [GRANT_PLAN_REF],
    stoppedCharges: [],
    endingCourtesies: [],
    closedDeferredBalances: [],
    convertedAddons: []
};
function translate(key: string, params?: Record<string, unknown>) {
    let node: unknown = key.startsWith('admin-common.') ? common : es;
    for (const part of key.replace(/^admin-(billing|common)\./, '').split('.'))
        node =
            typeof node === 'object' && node ? (node as Record<string, unknown>)[part] : undefined;
    if (typeof node !== 'string') return key;
    return Object.entries(params ?? {}).reduce(
        (value, [name, replacement]) =>
            value
                .replaceAll(`{{${name}}}`, String(replacement))
                .replaceAll(`{${name}}`, String(replacement)),
        node
    );
}
const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { readonly children: React.ReactNode }) => <a href="/">{children}</a>
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: translate, locale: 'es' })
}));

const live = vi.fn();
const grantAct = vi.fn();
const anchorAct = vi.fn();
const refetch = vi.fn();
const emptyQuery = {
    data: undefined,
    error: null as unknown,
    isLoading: false,
    isFetching: false,
    refetch
};
const grantPreview = vi.fn();
const revocationPreview = vi.fn();
const revoke = vi.fn();
const liveGrant = {
    beneficiary: BENEFICIARY_REF,
    grant: {
        permanentGrantId: grantId,
        anchors: [
            {
                vertical: 'accommodation',
                planId,
                plan: GRANT_PLAN_REF,
                floorPlanVersionId: versionId
            }
        ],
        includesAddons: false,
        createdAt: '2026-10-01T00:00:00.000Z'
    }
};
vi.mock('../../hooks/usePermanentGrants', () => ({
    useLivePermanentGrant: (input: unknown) => live(input),
    usePermanentGrantPreview: ({ body }: { body: unknown }) => (body ? grantPreview() : emptyQuery),
    usePermanentGrantAnchorPreview: ({ body }: { body: unknown }) =>
        body ? { ...emptyQuery, data: preview } : emptyQuery,
    usePermanentGrantRevocationPreview: () => revocationPreview(),
    usePermanentGrantRevocation: () => ({ mutateAsync: revoke, isPending: false }),
    usePermanentGrant: () => ({ mutateAsync: grantAct, isPending: false }),
    usePermanentGrantAnchor: () => ({ mutateAsync: anchorAct, isPending: false })
}));
vi.mock('@/features/billing-plan-catalog/hooks/usePlanCatalog', () => ({
    useAdminPlanCatalog: () => ({
        data: { plans: [{ planId, name: 'Test plan', currentVersion: { versionId } }] },
        isError: false,
        isSuccess: true
    })
}));
beforeEach(() => {
    vi.clearAllMocks();
    live.mockReturnValue({ ...emptyQuery, data: { beneficiary: BENEFICIARY_REF, grant: null } });
    grantPreview.mockReturnValue({ ...emptyQuery, data: preview });
    revocationPreview.mockReturnValue(emptyQuery);
    grantAct.mockResolvedValue({ permanentGrantId: grantId });
    anchorAct.mockResolvedValue({ anchorId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' });
});

describe('AC:B13a:6 — beneficiary screen (support for TEST:B13a:5)', () => {
    it.each(['grant', 'anchor'] as const)('%s acts only after confirmation', async (action) => {
        if (action === 'anchor') {
            live.mockReturnValue({
                ...emptyQuery,
                data: liveGrant
            });
        }
        const user = userEvent.setup({ delay: null });
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        await user.click(screen.getByTestId(`permanent-grant-${action}-action`));
        await user.selectOptions(screen.getByTestId('permanent-grant-plan'), planId);
        if (action === 'grant') {
            await user.type(screen.getByTestId('permanent-grant-reason'), '  Grant test  ');
        }
        fireEvent.submit(screen.getByTestId(`permanent-grant-${action}-form`));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByTestId('permanent-grant-confirm-submit')).toBeInTheDocument();
        expect(grantAct).not.toHaveBeenCalled();
        expect(anchorAct).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('permanent-grant-confirm-submit'));
        const anchor = {
            vertical: 'accommodation',
            planId,
            floorPlanVersionId: versionId
        };
        const expected =
            action === 'grant'
                ? {
                      beneficiaryUserId: userId,
                      reason: 'Grant test',
                      includesAddons: false,
                      anchors: [anchor]
                  }
                : { permanentGrantId: grantId, userId, body: anchor };
        const act = action === 'grant' ? grantAct : anchorAct;
        await waitFor(() => expect(act).toHaveBeenCalledExactlyOnceWith(expected));
        expect(action === 'grant' ? anchorAct : grantAct).not.toHaveBeenCalled();
    });

    it.each([
        'grant',
        'anchor'
    ] as const)('canceling %s preview never performs the act', async (action) => {
        if (action === 'anchor') {
            live.mockReturnValue({
                ...emptyQuery,
                data: liveGrant
            });
        }
        const user = userEvent.setup({ delay: null });
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        await user.click(screen.getByTestId(`permanent-grant-${action}-action`));
        await user.selectOptions(screen.getByTestId('permanent-grant-plan'), planId);
        if (action === 'grant') {
            await user.type(screen.getByTestId('permanent-grant-reason'), 'Grant test');
        }
        fireEvent.submit(screen.getByTestId(`permanent-grant-${action}-form`));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByTestId('permanent-grant-confirm-submit')).toBeInTheDocument();
        await user.click(screen.getByText('Volver'));
        expect(screen.queryByTestId('permanent-grant-confirm-submit')).not.toBeInTheDocument();
        expect(grantAct).not.toHaveBeenCalled();
        expect(anchorAct).not.toHaveBeenCalled();
    });

    it.each([
        'grant',
        'anchor'
    ] as const)('%s: the confirmation and the result say who and which plan, never an id (HOS-4576)', async (action) => {
        if (action === 'anchor') live.mockReturnValue({ ...emptyQuery, data: liveGrant });
        const user = userEvent.setup({ delay: null });
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        await user.click(screen.getByTestId(`permanent-grant-${action}-action`));
        await user.selectOptions(screen.getByTestId('permanent-grant-plan'), planId);
        if (action === 'grant')
            await user.type(screen.getByTestId('permanent-grant-reason'), 'Grant test');
        fireEvent.submit(screen.getByTestId(`permanent-grant-${action}-form`));
        expect(screen.getByTestId('permanent-grant-subject')).toHaveTextContent(
            'Persona: Ana Pérez · ana@example.test'
        );
        await user.click(screen.getByTestId('permanent-grant-confirm-submit'));

        const result = await screen.findByTestId('permanent-grant-result');
        expect(result).toHaveTextContent(
            action === 'grant' ? 'Grant otorgado.' : 'Vertical anclada.'
        );
        expect(result).toHaveTextContent('Persona: Ana Pérez · ana@example.test');
        expect(result).toHaveTextContent('Plan: Profesional');
        expect(plainText(document.body)).not.toMatch(VISIBLE_UUID);
    });

    it('revoking says whose access it was once done', async () => {
        live.mockReturnValue({ ...emptyQuery, data: liveGrant });
        revocationPreview.mockReturnValue({
            ...emptyQuery,
            data: {
                beneficiary: BENEFICIARY_REF,
                plans: [GRANT_PLAN_REF],
                permanentGrantId: grantId,
                verticalsLosingService: ['accommodation'],
                addonsTurnedOff: [],
                stoppedCharges: [],
                trialReturns: false,
                oldDebitResumes: false
            }
        });
        revoke.mockResolvedValue({ revokedAt: '2026-10-12T15:00:00.000Z' });
        const user = userEvent.setup({ delay: null });
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        await user.click(screen.getByTestId('permanent-grant-revoke-action'));
        await user.type(screen.getByTestId('permanent-grant-revocation-reason'), 'pedido');
        await user.click(screen.getByTestId('permanent-grant-revocation-submit'));

        const result = await screen.findByTestId('permanent-grant-result');
        expect(result).toHaveTextContent('Revocado el 12/10/2026');
        expect(result).toHaveTextContent('Persona: Ana Pérez · ana@example.test');
        expect(result).toHaveTextContent('Plan: Profesional');
    });

    it('finds the person by name on the server and opens them, with no id to type (HOS-4576)', async () => {
        fetchApi.mockImplementation(async ({ path }: { path: string }) => ({
            data: {
                data: {
                    items: path.includes('q=ana')
                        ? [{ id: userId, label: 'Ana Pérez', slug: 'ana-perez' }]
                        : []
                }
            }
        }));
        const onSearch = vi.fn();
        render(<PermanentGrantsScreen onSearch={onSearch} />);
        expect(live).toHaveBeenCalledWith({ userId: '', enabled: false });
        expect(screen.queryByRole('textbox')).toBeNull();

        fireEvent.click(screen.getByRole('combobox', { name: /Persona/ }));
        fireEvent.change(await screen.findByPlaceholderText(/buscar|search/i), {
            target: { value: 'ana' }
        });
        await userEvent
            .setup({ delay: null })
            .click(await screen.findByRole('option', { name: 'Ana Pérez' }));

        expect(onSearch).toHaveBeenCalledExactlyOnceWith(userId);
    });

    it.each([
        ['the person', 'live'],
        ['the preview', 'preview']
    ] as const)('when the names of %s cannot be read it offers a retry and nothing to confirm', async (_, failing) => {
        const failed = { ...emptyQuery, error: new Error('down') };
        if (failing === 'live') live.mockReturnValue(failed);
        else grantPreview.mockReturnValue(failed);
        const user = userEvent.setup({ delay: null });
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        if (failing === 'preview') {
            await user.click(screen.getByTestId('permanent-grant-grant-action'));
            await user.selectOptions(screen.getByTestId('permanent-grant-plan'), planId);
            await user.type(screen.getByTestId('permanent-grant-reason'), 'Grant test');
            fireEvent.submit(screen.getByTestId('permanent-grant-grant-form'));
        } else {
            expect(screen.queryByTestId('permanent-grant-grant-action')).toBeNull();
        }

        expect(screen.getByRole('alert')).toHaveTextContent('No se pudo leer la información.');
        expect(document.body).not.toHaveTextContent('ya no existe');
        expect(screen.queryByTestId('permanent-grant-confirm-submit')).toBeNull();
        await user.click(screen.getByTestId('permanent-grant-retry'));
        expect(refetch).toHaveBeenCalledOnce();
    });

    it('does not offer a grant to a person that no longer exists', () => {
        live.mockReturnValue({
            ...emptyQuery,
            data: {
                beneficiary: { ...BENEFICIARY_REF, name: null, context: [], status: 'missing' },
                grant: null
            }
        });
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        expect(screen.getByTestId('permanent-grant-live')).toHaveTextContent(
            'Persona que ya no existe'
        );
        expect(screen.queryByTestId('permanent-grant-grant-action')).toBeNull();
    });

    it('offers grant only when there is no live grant', () => {
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        expect(screen.getByTestId('permanent-grant-live')).toHaveTextContent('Sin grant vivo');
        expect(screen.getByTestId('permanent-grant-grant-action')).toBeInTheDocument();
        expect(screen.queryByTestId('permanent-grant-revoke-action')).toBeNull();
    });

    it('offers anchor and revoke only with a live grant', () => {
        live.mockReturnValue({
            ...emptyQuery,
            data: liveGrant
        });
        render(
            <PermanentGrantsScreen
                initialUserId={userId}
                onSearch={() => undefined}
            />
        );
        const section = screen.getByTestId('permanent-grant-live');
        expect(section).toHaveTextContent('Ana Pérez');
        expect(section).toHaveTextContent('Profesional');
        expect(plainText(section)).not.toMatch(VISIBLE_UUID);
        expect(screen.getByTestId('permanent-grant-anchor-action')).toBeInTheDocument();
        expect(screen.getByTestId('permanent-grant-revoke-action')).toBeInTheDocument();
        expect(screen.queryByTestId('permanent-grant-grant-action')).toBeNull();
    });
});
