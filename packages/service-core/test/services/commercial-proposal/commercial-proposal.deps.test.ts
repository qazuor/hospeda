/** HOS-3250: what the proposal service uses when a caller leaves options out. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveProposalServiceDeps } from '../../../src/services/commercial-proposal/commercial-proposal.deps.js';

const required = {
    catalogReader: {},
    labelResolver: {},
    settingsReader: {}
} as never as Parameters<typeof resolveProposalServiceDeps>[0];

describe('resolveProposalServiceDeps', () => {
    afterEach(() => vi.useRealTimers());

    it('defaults to the system clock, read on each call, and the public site', () => {
        vi.useFakeTimers();
        const { clock, siteUrl } = resolveProposalServiceDeps(required);

        for (const at of ['2026-03-17T12:00:00.000Z', '2026-03-18T12:00:00.000Z']) {
            vi.setSystemTime(new Date(at));
            expect(clock().toISOString()).toBe(at);
        }
        expect(siteUrl).toBe('https://hospeda.com.ar');
    });

    it('keeps the ones the caller gives', () => {
        const clock = () => new Date(0);

        expect(
            resolveProposalServiceDeps({ ...required, clock, siteUrl: 'https://site.test' })
        ).toMatchObject({ clock, siteUrl: 'https://site.test' });
    });
});
