/**
 * @file TrackingModeNotice.test.tsx
 * @description HOS-3216 AC-15: the legal paragraph and the banner tell the truth
 * of the tracking mode in force; the server render is the neutral text.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CookieConsentBanner } from '@/components/legal/CookieConsentBanner.client';
import { TrackingModeNotice } from '@/components/legal/TrackingModeNotice.client';
import { resetTrackingModeForTests } from '@/lib/analytics/tracking-mode';
import { createTranslations } from '@/lib/i18n';

const TEXTS = { neutral: 'NEUTRAL', consent: 'CONSENT TEXT', all: 'ALL TEXT' } as const;

function modeResponse(mode: string): Response {
    return new Response(JSON.stringify({ success: true, data: { mode } }), { status: 200 });
}

describe('TrackingModeNotice', () => {
    beforeEach(() => {
        resetTrackingModeForTests();
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('server-renders the neutral text', () => {
        const html = renderToString(<TrackingModeNotice {...TEXTS} />);

        expect(html).toContain('NEUTRAL');
        expect(html).not.toContain('ALL TEXT');
        expect(html).not.toContain('CONSENT TEXT');
    });

    it('shows the all text when the mode is all', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('all')));

        render(<TrackingModeNotice {...TEXTS} />);

        await waitFor(() =>
            expect(screen.getByTestId('tracking-mode-notice')).toHaveTextContent('ALL TEXT')
        );
    });

    it('shows the consent text when the mode is consent', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('consent')));

        render(<TrackingModeNotice {...TEXTS} />);

        await waitFor(() =>
            expect(screen.getByTestId('tracking-mode-notice')).toHaveTextContent('CONSENT TEXT')
        );
    });

    it('falls back to the consent text when the endpoint fails (fail closed)', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));

        render(<TrackingModeNotice {...TEXTS} />);

        await waitFor(() =>
            expect(screen.getByTestId('tracking-mode-notice')).toHaveTextContent('CONSENT TEXT')
        );
    });
});

describe('CookieConsentBanner analytics description (HOS-3216)', () => {
    beforeEach(() => {
        resetTrackingModeForTests();
        globalThis.ResizeObserver ??= class {
            observe(): void {}
            unobserve(): void {}
            disconnect(): void {}
        } as unknown as typeof ResizeObserver;
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function openCustomize(): Promise<void> {
        render(
            <CookieConsentBanner
                locale="es"
                cookiesPolicyUrl="https://hospeda.com.ar/es/legal/cookies/"
            />
        );
        fireEvent.click(await screen.findByRole('button', { name: /personalizar/i }));
    }

    it.each([
        { mode: 'all', shown: 'descriptionAllMode', hidden: 'description' },
        { mode: 'consent', shown: 'description', hidden: 'descriptionAllMode' }
    ])('tells the truth of the $mode mode on the first level', async ({ mode, shown, hidden }) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse(mode)));
        const { t } = createTranslations('es');

        render(
            <CookieConsentBanner
                locale="es"
                cookiesPolicyUrl="https://hospeda.com.ar/es/legal/cookies/"
            />
        );
        const dialog = await screen.findByRole('dialog');

        await waitFor(() => expect(dialog).toHaveTextContent(t(`cookieConsent.${shown}`)));
        expect(dialog).not.toHaveTextContent(t(`cookieConsent.${hidden}`));
    });

    it('uses the all-mode description when the mode is all', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('all')));
        const { t } = createTranslations('es');

        await openCustomize();

        await waitFor(() =>
            expect(
                screen.getByText(t('cookieConsent.categories.analytics.descriptionAllMode'))
            ).toBeInTheDocument()
        );
    });

    it('keeps the consent description when the mode is consent', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(modeResponse('consent')));
        const { t } = createTranslations('es');

        await openCustomize();

        expect(
            await screen.findByText(t('cookieConsent.categories.analytics.description'))
        ).toBeInTheDocument();
    });
});
