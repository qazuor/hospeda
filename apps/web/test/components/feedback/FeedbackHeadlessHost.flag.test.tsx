/**
 * @file FeedbackHeadlessHost.flag.test.tsx
 * @description Reporting a problem while `feedback-widget` is cut, reactivated or
 * unreadable (HOS-3700, AC-F3-6.9). The host and the flag client are
 * real; only the network and the clock are not.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeedbackHeadlessHost } from '@/components/feedback/FeedbackHeadlessHost.client';
import { clearToasts, getToasts } from '@/store/toast-store';

vi.mock('@/components/feedback/load-feedback-styles', () => ({
    loadFeedbackStyles: () => Promise.resolve()
}));

const PAUSED = 'Los reportes están pausados por el momento.';

/** What the API does with the next questions. */
let answerFlags: (signal: AbortSignal) => Promise<Response>;
const fetchMock = vi.fn((url: string, init: RequestInit) => {
    if (!String(url).endsWith('/api/v1/public/flags/me')) {
        return Promise.reject(new Error(`unexpected request: ${url}`));
    }
    return answerFlags(init.signal as AbortSignal);
});
const onAck = vi.fn();

const answer = (isEnabled: boolean) => async () =>
    Response.json({ success: true, data: { 'feedback-widget': isEnabled } });

/** Never answers: it only ends when the client gives up. */
const hang = (signal: AbortSignal) =>
    new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError'))
        );
    });

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const pressShortcut = (): void => {
    fireEvent.keyDown(document.body, { key: 'F', ctrlKey: true, shiftKey: true });
};
const askToOpen = (): void => {
    act(() => {
        window.dispatchEvent(new CustomEvent('feedback:open'));
    });
};
const form = () => screen.queryByRole('dialog');
const notices = () => getToasts().map(({ message }) => message);

// jsdom has no modal dialogs.
beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
        this.open = false;
    };
});

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockClear();
    onAck.mockClear();
    clearToasts();
    document.documentElement.setAttribute('data-locale', 'es');
    window.addEventListener('feedback:ack', onAck);
    answerFlags = answer(true);
});

afterEach(() => {
    cleanup();
    window.removeEventListener('feedback:ack', onAck);
    document.documentElement.removeAttribute('data-locale');
    document.querySelector('.error-banner')?.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

const show = () => render(<FeedbackHeadlessHost apiUrl="http://localhost:3001" />);

describe.each([
    ['the shortcut', pressShortcut],
    ['the feedback:open event', askToOpen]
])('reporting from %s', (_name, attempt) => {
    it('asks nothing until somebody tries', async () => {
        show();
        await advance(5_000);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('opens the form while reports are on', async () => {
        show();
        attempt();
        await advance(0);
        expect(form()).toBeInTheDocument();
        expect(notices()).toEqual([]);
    });

    it('shows the notice instead of the form while they are cut', async () => {
        answerFlags = answer(false);
        show();
        attempt();
        await advance(0);
        expect(notices()).toEqual([PAUSED]);
        expect(form()).toBeNull();
    });

    it('answers feedback:ack before the flag is known', async () => {
        answerFlags = hang;
        show();
        attempt();
        expect(onAck).toHaveBeenCalledTimes(1);
        expect(form()).toBeNull();
        // Let the shared request end, or the next test would inherit it.
        await advance(2_000);
    });

    it('follows a cut and a reactivation without reloading', async () => {
        answerFlags = answer(false);
        show();
        attempt();
        await advance(0);
        expect(form()).toBeNull();

        answerFlags = answer(true);
        attempt();
        await advance(0);
        expect(form()).toBeInTheDocument();
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['the network fails', () => Promise.reject(new TypeError('Failed to fetch'))],
        ['the API fails', async () => new Response('<html>', { status: 502 })],
        ['the answer lacks the flag', async () => Response.json({ success: true, data: {} })]
    ])('opens the form when %s', async (_case, respond) => {
        answerFlags = respond;
        show();
        attempt();
        await advance(0);
        expect(form()).toBeInTheDocument();
        expect(notices()).toEqual([]);
    });

    it('opens the form when the answer takes more than two seconds', async () => {
        answerFlags = hang;
        show();
        attempt();
        await advance(1_900);
        expect(form()).toBeNull();
        await advance(200);
        expect(form()).toBeInTheDocument();
    });
});

describe('more than one attempt', () => {
    it('shares one request and gives one notice, answering both', async () => {
        answerFlags = answer(false);
        show();
        askToOpen();
        pressShortcut();
        await advance(0);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(notices()).toEqual([PAUSED]);
        expect(onAck).toHaveBeenCalledTimes(2);
    });

    it('closes with the shortcut without asking again', async () => {
        show();
        pressShortcut();
        await advance(0);
        expect(form()).toBeInTheDocument();
        // Focus moves into the form, where the shortcut is ignored: press it on the page.
        pressShortcut();
        await advance(0);
        expect(form()).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});

describe('the notice', () => {
    it.each([
        ['en', 'Reports are paused for now.'],
        ['pt', 'Os relatos estão pausados no momento.']
    ])('speaks the language of the page now on screen (%s)', async (locale, text) => {
        answerFlags = answer(false);
        show();
        document.documentElement.setAttribute('data-locale', locale);
        askToOpen();
        await advance(0);
        expect(notices()).toEqual([text]);
    });
});

/** Runs the script `ErrorBanner.astro` ships, over a page location that can be read back. */
function mountErrorBanner(): { href: string } {
    const source = readFileSync(
        resolve(import.meta.dirname, '../../../src/components/shared/feedback/ErrorBanner.astro'),
        'utf8'
    );
    const script = source.match(/<script>([\s\S]*?)<\/script\b[^>]*>/i)?.[1] ?? '';
    const code = ts.transpileModule(script, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
    }).outputText;
    const location = { href: 'https://hospeda.test/es/alojamientos/', pathname: '/es/' };
    const page = {
        location,
        addEventListener: window.addEventListener.bind(window),
        removeEventListener: window.removeEventListener.bind(window),
        dispatchEvent: window.dispatchEvent.bind(window)
    };
    const banner = document.createElement('div');
    banner.className = 'error-banner';
    banner.innerHTML = '<button type="button" data-action="report">Reportar</button>';
    document.body.append(banner);
    new Function('window', code)(page);
    document.dispatchEvent(new Event('astro:page-load'));
    return location;
}

describe('the error banner', () => {
    it('stays on the page when reports are cut, even if the flag is slow', async () => {
        answerFlags = async () => {
            await new Promise((done) => setTimeout(done, 1_000));
            return Response.json({ success: true, data: { 'feedback-widget': false } });
        };
        show();
        const location = mountErrorBanner();
        fireEvent.click(screen.getByRole('button', { name: 'Reportar' }));
        await advance(1_500);
        expect(location.href).toBe('https://hospeda.test/es/alojamientos/');
        expect(notices()).toEqual([PAUSED]);
        expect(form()).toBeNull();
    });

    it('leaves for the standalone page when nobody answers (control)', async () => {
        const location = mountErrorBanner();
        fireEvent.click(screen.getByRole('button', { name: 'Reportar' }));
        await advance(600);
        expect(location.href).toContain('/es/feedback/?');
    });
});
