/**
 * @file WhatsNewPageList.mark-all-seen.test.tsx
 * @description Regression test: the unseen badges count ALL unseen entries, but
 * the page only marked the visible ones (10 per page, plus the section filter),
 * so 6 unseen entries sitting past position 10 kept the badge at 6 forever.
 * Visiting the page now marks every unseen entry, while the rows that were
 * unseen on arrival keep their "new" marker for the visit. Runs against the REAL
 * `useWhatsNew` hook with a stubbed `fetch`, so the PATCH bodies are the ones the
 * API would receive.
 */

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WhatsNewPageList } from '../../../src/components/account/WhatsNewPageList.client';
import { clearWhatsNewCache } from '../../../src/hooks/use-whats-new';

/**
 * The first render pays the cold module cost; under CI load it has taken 1.4s,
 * past waitFor's 1s default, so every wait gets a wider ceiling.
 */
const WAIT = { timeout: 5000 } as const;

/** 15 entries; indexes 10-14 are unseen, so none of them is on the first page (10 rows). */
const UNSEEN_INDEXES = new Set([10, 11, 12, 13, 14]);

function buildItems(): ReadonlyArray<Record<string, unknown>> {
    return Array.from({ length: 15 }, (_, i) => ({
        id: `entry-${i}`,
        title: `Entry ${i}`,
        body: 'Body',
        publishedAt: '2026-01-01',
        highlight: false,
        seen: !UNSEEN_INDEXES.has(i)
    }));
}

function jsonResponse(data: unknown): Response {
    return new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
    });
}

function patchedIds(): string[] {
    return vi
        .mocked(fetch)
        .mock.calls.filter(
            (call) => typeof call[0] === 'string' && call[0].includes('whats-new-seen')
        )
        .flatMap((call) => JSON.parse((call[1] as RequestInit).body as string).ids as string[]);
}

describe('WhatsNewPageList marks every unseen entry as seen', () => {
    beforeEach(() => {
        clearWhatsNewCache();
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: unknown) =>
                String(url).includes('whats-new-seen')
                    ? jsonResponse({ success: true })
                    : jsonResponse({ data: { items: buildItems(), unseenCount: 5 } })
            )
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('sends the unseen ids that sit beyond the first page', async () => {
        render(<WhatsNewPageList locale="en" />);

        await waitFor(() => expect(patchedIds()).toHaveLength(UNSEEN_INDEXES.size), WAIT);

        expect(patchedIds().sort()).toEqual([...UNSEEN_INDEXES].map((i) => `entry-${i}`).sort());
    });

    it('keeps the "new" marker on rows that were unseen on arrival, after they flip to seen', async () => {
        const { container } = render(<WhatsNewPageList locale="en" />);

        await waitFor(() => expect(patchedIds()).toHaveLength(UNSEEN_INDEXES.size), WAIT);
        // Reveal the entries past the first page.
        screen.getByRole('button', { name: 'Show more' }).click();
        await waitFor(() => expect(container.querySelectorAll('article')).toHaveLength(15), WAIT);

        const articles = Array.from(container.querySelectorAll('article'));
        const marked = articles.filter((article) => !article.hasAttribute('data-seen'));
        // Only the 5 entries unseen on arrival read as "new"; the others stay read.
        expect(marked).toHaveLength(UNSEEN_INDEXES.size);
        expect(articles[10]).not.toHaveAttribute('data-seen');
        expect(articles[0]).toHaveAttribute('data-seen', 'true');
    });

    it('does not send a second PATCH once everything is seen', async () => {
        render(<WhatsNewPageList locale="en" />);
        await waitFor(() => expect(patchedIds()).toHaveLength(UNSEEN_INDEXES.size), WAIT);

        await new Promise((resolve) => setTimeout(resolve, 30));

        expect(patchedIds()).toHaveLength(UNSEEN_INDEXES.size);
    });
});
