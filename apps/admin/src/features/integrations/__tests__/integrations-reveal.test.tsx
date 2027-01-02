import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    expectDraftIsGuarded,
    UNSAVED_CHANGES_KEYS
} from '../../../../test/helpers/expect-draft-is-guarded';
import { RotateCredentialDialog } from '../components/RotateCredentialDialog';
import { type RevealedCredentials, SecretRevealDialog } from '../components/SecretRevealDialog';
import { CLIENT_ID, renderWithClient, translate, translatePlural } from './test-helpers';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ locale: 'es-AR', t: translate, tPlural: translatePlural })
}));

const SECRET = 'fixture-signing-value-0001';

function RevealHarness() {
    const [reveal, setReveal] = useState<RevealedCredentials | null>({
        title: 'created',
        apiKey: 'key_abc',
        signingSecret: SECRET
    });
    return (
        <SecretRevealDialog
            reveal={reveal}
            onClose={() => setReveal(null)}
        />
    );
}

function RotateHarness() {
    const [reveal, setReveal] = useState<RevealedCredentials | null>(null);
    const [open, setOpen] = useState(true);
    return (
        <>
            <RotateCredentialDialog
                clientName="CRM"
                clientId={CLIENT_ID}
                kind={open ? 'secret' : null}
                onOpenChange={setOpen}
                onRevealed={setReveal}
            />
            <SecretRevealDialog
                reveal={reveal}
                onClose={() => setReveal(null)}
            />
        </>
    );
}

describe('HOS-2780 one-time reveal', () => {
    beforeEach(() => fetchApi.mockReset());

    it('shows the values with the warning and removes them when the dialog closes', () => {
        render(<RevealHarness />);

        expect(screen.getByTestId('integration-reveal-api-key').textContent).toBe('key_abc');
        expect(screen.getByTestId('integration-reveal-signing-secret').textContent).toBe(SECRET);
        expect(screen.getByRole('alert').textContent).toContain('No se van a volver a mostrar');

        fireEvent.click(screen.getByTestId('integration-reveal-done'));

        expect(screen.queryByText(SECRET)).toBeNull();
        expect(document.body.textContent).not.toContain(SECRET);
    });

    it('rotates with the typed grace period, reveals once and never caches the secret', async () => {
        fetchApi.mockResolvedValue({
            status: 200,
            data: { success: true, data: { client: { id: CLIENT_ID }, signingSecret: SECRET } }
        });
        const { client } = renderWithClient(<RotateHarness />);

        fireEvent.change(screen.getByTestId('integration-grace-hours'), {
            target: { value: '48' }
        });
        fireEvent.click(screen.getByTestId('integration-rotate-confirm'));

        await screen.findByTestId('integration-reveal-signing-secret');
        expect(screen.queryByTestId('integration-rotate-dialog')).toBeNull();
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(fetchApi).toHaveBeenCalledWith({
            path: `/api/v1/admin/integrations/clients/${CLIENT_ID}/rotate-secret`,
            method: 'POST',
            body: { graceHours: 48 }
        });

        await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0));
        expect(
            JSON.stringify(
                client
                    .getQueryCache()
                    .getAll()
                    .map((q) => q.state.data)
            )
        ).not.toContain(SECRET);

        fireEvent.click(screen.getByTestId('integration-reveal-done'));
        expect(document.body.textContent).not.toContain(SECRET);
    });

    it('refuses a grace period above 168 hours without calling the API', async () => {
        renderWithClient(<RotateHarness />);

        fireEvent.change(screen.getByTestId('integration-grace-hours'), {
            target: { value: '169' }
        });
        fireEvent.click(screen.getByTestId('integration-rotate-confirm'));

        await waitFor(() => expect(document.body.textContent).toContain('entre 0 y 168'));
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('asks before discarding an edited grace period and calls nothing', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithClient(<RotateHarness />);
        const field = () => screen.getByTestId('integration-grace-hours');
        await user.clear(field());
        await user.type(field(), '48');
        await expectDraftIsGuarded({
            user,
            field,
            value: 48,
            cancelName: translate('admin-integrations.common.cancel'),
            names: UNSAVED_CHANGES_KEYS
        });
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('closes an untouched rotation without asking', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithClient(<RotateHarness />);
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('names the client whose credential is rotated', () => {
        renderWithClient(<RotateHarness />);
        expect(screen.getByRole('dialog')).toHaveTextContent('CRM');
    });
});
