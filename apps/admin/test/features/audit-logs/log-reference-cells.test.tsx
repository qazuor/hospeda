import type { AuditLogEntry } from '@repo/schemas';
import { screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LogPeople, LogPerson } from '@/components/entity-ref/LogPeople';
import { AuditReferences } from '@/features/audit-logs/components/AuditReferences';
import { ActorCell } from '@/features/audit-logs/config/audit-logs.columns';
import { fetchApi } from '@/lib/api/client';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
// The link itself is covered by EntityRef.test.tsx; here only who is named matters.
vi.mock('@/components/entity-ref/EntityRef', () => ({
    EntityRef: ({
        entity,
        loadError
    }: {
        readonly entity?: { readonly status: string; readonly name: string | null };
        readonly loadError?: unknown;
    }) => <span>{loadError ? 'load-error' : `${entity?.status}:${entity?.name}`}</span>
}));

const id = 'aa000000-0000-4000-8000-000000000001';
const event = (values: Partial<AuditLogEntry>) =>
    ({
        id,
        actorId: null,
        actorRole: null,
        targetId: null,
        entity: null,
        ...values
    }) as AuditLogEntry;

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

it('names the account of a security event', async () => {
    vi.mocked(fetchApi).mockResolvedValue({
        data: { refs: [{ type: 'user', id, status: 'ok', name: 'Ana', context: [] }] }
    } as never);
    const row = event({ actorId: id, actorRole: 'ADMIN' });
    renderWithProviders(
        <AuditReferences rows={[row]}>
            <ActorCell row={row} />
        </AuditReferences>
    );
    expect(await screen.findByText('ok:Ana')).toBeVisible();
    expect(document.body).not.toHaveTextContent(id);
});

it('keeps the role of a security event that has no account, without asking for names', () => {
    const row = event({ actorRole: 'SYSTEM' });
    renderWithProviders(
        <AuditReferences rows={[row]}>
            <ActorCell row={row} />
        </AuditReferences>
    );
    expect(screen.getByTestId('audit-cell-actor')).toHaveTextContent('SYSTEM');
    expect(fetchApi).not.toHaveBeenCalled();
});

it('offers the retry when the names of a log page cannot be read', async () => {
    vi.mocked(fetchApi).mockRejectedValue(new Error('down'));
    renderWithProviders(
        <LogPeople ids={[id, id, null]}>
            <LogPerson id={id} />
        </LogPeople>
    );
    expect(await screen.findByText('load-error', {}, { timeout: 8000 })).toBeVisible();
    expect(document.body).not.toHaveTextContent(id);
});

it('does not promise a name outside a log page', () => {
    renderWithProviders(<LogPerson id={id} />);
    expect(document.body).not.toHaveTextContent(/cargando/i);
    expect(document.body).not.toHaveTextContent(id);
});
