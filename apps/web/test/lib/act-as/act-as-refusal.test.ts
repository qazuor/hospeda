/**
 * @file act-as-refusal.test.ts
 * @vitest-environment jsdom
 * @description What the web does with a refusal inside a customer's account (HOS-354 §6.4).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchActAs } from '@/lib/act-as/act-as-refusal';
import { apiClient } from '@/lib/api/client';

const { showConfirmationDialog, addToast } = vi.hoisted(() => ({
    showConfirmationDialog: vi.fn(),
    addToast: vi.fn()
}));
vi.mock('@/lib/forms/show-confirmation-dialog', () => ({ showConfirmationDialog }));
vi.mock('@/store/toast-store', () => ({ addToast }));
vi.mock('@/lib/env', () => ({ getApiUrl: () => 'https://api.test' }));

const refusal = (status: number, reason: string) =>
    new Response(JSON.stringify({ success: false, error: { code: 'X', message: 'x', reason } }), {
        status,
        headers: { 'content-type': 'application/json' }
    });
const done = () =>
    new Response(JSON.stringify({ success: true, data: { ok: 1 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
    });
const fetchMock = vi.fn();
const confirmHeaderOf = (call: number): string | null =>
    new Headers(fetchMock.mock.calls[call]?.[1]?.headers).get('X-Act-As-Confirm');

beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(navigator, 'userActivation', {
        configurable: true,
        value: { isActive: true }
    });
});

describe('apiClient inside a customer account', () => {
    it('asks first and sends the confirmed request once', async () => {
        fetchMock
            .mockResolvedValueOnce(refusal(409, 'ACT_AS_CONFIRMATION_REQUIRED'))
            .mockResolvedValueOnce(done());
        showConfirmationDialog.mockResolvedValue(true);

        const result = await apiClient.postProtected({ path: '/api/v1/protected/x/1/reply' });

        expect(result.ok).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(confirmHeaderOf(0)).toBeNull();
        expect(confirmHeaderOf(1)).toBe('true');
    });

    it('sends nothing else when the operator cancels', async () => {
        fetchMock.mockResolvedValueOnce(refusal(409, 'ACT_AS_CONFIRMATION_REQUIRED'));
        showConfirmationDialog.mockResolvedValue(false);

        const result = await apiClient.postProtected({ path: '/api/v1/protected/x/1/reply' });

        expect(result.ok).toBe(false);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('says that publishing can start the free trial', async () => {
        fetchMock.mockResolvedValueOnce(refusal(409, 'ACT_AS_CONFIRMATION_REQUIRED'));
        showConfirmationDialog.mockResolvedValue(false);

        await apiClient.postProtected({ path: '/api/v1/protected/venues/1/publish' });

        expect(showConfirmationDialog.mock.calls[0]?.[0].message).toContain('prueba gratis');
    });

    it('explains a refused action, but not one the person did not ask for', async () => {
        fetchMock.mockImplementation(async () => refusal(403, 'ACT_AS_FORBIDDEN'));

        await apiClient.postProtected({ path: '/api/v1/protected/x' });
        expect(addToast).toHaveBeenCalledTimes(1);

        Object.defineProperty(navigator, 'userActivation', {
            configurable: true,
            value: { isActive: false }
        });
        await apiClient.postProtected({ path: '/api/v1/protected/x' });
        expect(addToast).toHaveBeenCalledTimes(1);
        expect(showConfirmationDialog).not.toHaveBeenCalled();
    });

    it('leaves any other error alone', async () => {
        fetchMock.mockResolvedValueOnce(refusal(409, 'ALREADY_EXISTS'));

        const result = await apiClient.postProtected({ path: '/api/v1/protected/x' });

        expect(result.ok).toBe(false);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(addToast).not.toHaveBeenCalled();
    });
});

describe('fetchActAs', () => {
    it('repeats the request with the confirmation and keeps its headers', async () => {
        fetchMock
            .mockResolvedValueOnce(refusal(409, 'ACT_AS_CONFIRMATION_REQUIRED'))
            .mockResolvedValueOnce(done());
        showConfirmationDialog.mockResolvedValue(true);

        const response = await fetchActAs('https://api.test/x', {
            method: 'POST',
            headers: { 'content-type': 'application/json' }
        });

        expect(response.status).toBe(200);
        expect(confirmHeaderOf(1)).toBe('true');
        expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('content-type')).toBe(
            'application/json'
        );
    });

    it('hands over an ordinary conflict with its body still readable', async () => {
        fetchMock.mockResolvedValueOnce(refusal(409, 'OTHER'));

        const response = await fetchActAs('https://api.test/x', { method: 'POST' });

        expect((await response.json()).error.reason).toBe('OTHER');
        expect(showConfirmationDialog).not.toHaveBeenCalled();
    });
});
