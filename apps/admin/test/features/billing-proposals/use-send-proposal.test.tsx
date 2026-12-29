import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useSendProposal } from '@/features/billing-proposals/hooks/use-send-proposal';
import { ApiError } from '@/lib/errors';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', async (load) => ({ ...(await load<object>()), fetchApi: api }));
const fields = {
    to: 'ana@example.test',
    subject: 'Proposal',
    bodyJson: {
        type: 'doc' as const,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
    }
};
function open() {
    const client = createTestQueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useSendProposal({ id: 'proposal', versionNumber: 3 }), { wrapper });
}
beforeEach(() => {
    api.mockReset();
});
it.each([
    400, 401, 403, 409, 429, 500
])('keeps uncertainty after check returns %s', async (status) => {
    api.mockRejectedValueOnce(new TypeError('network'))
        .mockRejectedValueOnce(new ApiError('refused', { status }))
        .mockResolvedValueOnce({ data: { status: 'sent', error: null } });
    const { result } = open();
    await act(async () => {
        await result.current.send({ fields });
    });
    await act(async () => {
        await result.current.checkAgain();
    });
    expect(result.current.session.status).toBe('unknown');
    expect(result.current.isLocked).toBe(true);
    expect(result.current.mayHaveLeft).toBe(true);
    await act(async () => {
        await result.current.send({ fields: { ...fields, subject: 'Changed' } });
    });
    expect(api).toHaveBeenCalledTimes(2);
    await act(async () => {
        await result.current.checkAgain();
    });
    expect(api.mock.calls[2]).toEqual(api.mock.calls[0]);
    expect(result.current.session.status).toBe('sent');
    expect(result.current.mayHaveLeft).toBe(false);
});
it.each([
    new TypeError('network'),
    new ApiError('server', { status: 500 }),
    new ApiError('gateway', { status: 502 })
])('treats a transport failure as unknown and checks the same request', async (error) => {
    api.mockRejectedValueOnce(error).mockResolvedValueOnce({
        data: { status: 'sent', error: null }
    });
    const { result } = open();
    const key = result.current.session.idempotencyKey;
    await act(async () => {
        await result.current.send({ fields });
    });
    expect(result.current.session.status).toBe('unknown');
    expect(result.current.isLocked).toBe(true);
    expect(api).toHaveBeenCalledTimes(1);
    await act(async () => {
        await result.current.send({ fields: { ...fields, subject: 'Changed' } });
    });
    expect(api).toHaveBeenCalledTimes(1);
    await act(async () => {
        await result.current.checkAgain();
    });
    expect(api).toHaveBeenCalledTimes(2);
    expect(api.mock.calls[1]).toEqual(api.mock.calls[0]);
    expect(result.current.session.idempotencyKey).toBe(key);
    expect(result.current.session.status).toBe('sent');
});
it('unlocks after a 4xx and keeps the key for corrected content', async () => {
    api.mockRejectedValueOnce(new ApiError('bad input', { status: 400 })).mockResolvedValueOnce({
        data: { status: 'sent', error: null }
    });
    const { result } = open();
    const key = result.current.session.idempotencyKey;
    await act(async () => {
        await result.current.send({ fields });
    });
    expect(result.current.session.status).toBe('editing');
    expect(result.current.isLocked).toBe(false);
    await act(async () => {
        await result.current.send({ fields: { ...fields, subject: 'Corrected' } });
    });
    expect(api.mock.calls[1]?.[0].body.idempotencyKey).toBe(key);
    expect(api.mock.calls[1]?.[0].body.subject).toBe('Corrected');
});
it('rotates only on explicit retry after a reported failure', async () => {
    api.mockResolvedValue({ data: { status: 'failed', error: 'Unavailable' } });
    const { result } = open();
    const key = result.current.session.idempotencyKey;
    await act(async () => {
        await result.current.send({ fields });
    });
    expect(result.current.session.status).toBe('failed');
    expect(result.current.session.idempotencyKey).toBe(key);
    act(() => {
        result.current.retry();
    });
    expect(result.current.session.idempotencyKey).not.toBe(key);
    expect(result.current.session.status).toBe('editing');
});
it('does not launch a second send while the first is pending', async () => {
    let resolve!: (value: unknown) => void;
    api.mockReturnValue(
        new Promise((done) => {
            resolve = done;
        })
    );
    const { result } = open();
    let pending!: Promise<void>;
    await act(async () => {
        pending = result.current.send({ fields });
        await result.current.send({ fields });
    });
    expect(api).toHaveBeenCalledTimes(1);
    expect(result.current.session.status).toBe('sending');
    await act(async () => {
        resolve({ data: { status: 'sent', error: null } });
        await pending;
    });
});
