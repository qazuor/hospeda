/**
 * HOS-3097 (0239) and HOS-3151 (0240) rewrite overlapping Spanish: the San José summary
 * and the Concordia airport sentence of `como-llegar-costa-del-uruguay`. These tests pin
 * that the translations land in every order the two migrations can meet on a live
 * database, and that 0240 then has nothing left to rewrite.
 */
import { describe, expect, it } from 'vitest';
import {
    sourceCorrections,
    translationPayload,
    up
} from '../../src/data-migrations/0239-hos-3097-translations';
import { staleFactFixes } from '../../src/data-migrations/0240-hos-3151-stale-facts';
import { applyFragmentFixes } from '../../src/data-migrations/helpers/fragmentFixes';
import { deterministicFixtureId } from '../../src/utils/deterministicFixtureId';
import { buildCtx, type Live, type Row, sourceRow } from './__helpers__/0239-translations-fake';

const POST_SLUG = 'como-llegar-costa-del-uruguay';

function payloadItems() {
    const destination = translationPayload.destinations.find(({ slug }) => slug === 'san-jose');
    const post = translationPayload.posts.find(({ slug }) => slug === POST_SLUG);
    if (!destination || !post) throw new Error('Missing San José or post 10 in the payload');
    return { destination, post };
}

function previousTexts(kind: 'destination' | 'post', slug: string, field: string): string[] {
    return sourceCorrections
        .filter((entry) => entry.kind === kind && entry.slug === slug && entry.field === field)
        .map(({ previousEs }) => previousEs);
}

function liveWith({ summary, content }: { summary: string; content: string }): {
    live: Live;
    destinationRow: Row;
    postRow: Row;
} {
    const { destination, post } = payloadItems();
    const destinationRow = sourceRow({ summary, description: destination.description.es });
    const postRow = sourceRow({ title: post.title.es, summary: post.summary.es, content });
    const live: Live = {
        destinations: new Map([
            [
                deterministicFixtureId({ seedKey: `destination:${destination.seedKey}` }),
                destinationRow
            ]
        ]),
        faqs: new Map(),
        posts: new Map([[post.slug, postRow]]),
        events: new Map()
    };
    return { live, destinationRow, postRow };
}

/** Whether 0240 would still rewrite any fragment of `value`. */
function staleFragmentsLeft(value: unknown): number {
    return applyFragmentFixes({ value: String(value), fixes: staleFactFixes }).applied;
}

function previousWithStaleFragment(): string[] {
    return previousTexts('post', POST_SLUG, 'content').filter(
        (text) => staleFragmentsLeft(text) > 0
    );
}

describe('0239 HOS-3097 and 0240 HOS-3151 ordering', () => {
    it('accepts both the pre-0240 and the post-0240 text of post 10 as a previous source', () => {
        // Arrange
        const previous = previousTexts('post', POST_SLUG, 'content');

        // Assert
        expect(previous).toHaveLength(2);
        expect(previous.filter((text) => staleFragmentsLeft(text) > 0)).toHaveLength(1);
        const [beforeBoth] = previous;
        const fixed = applyFragmentFixes({ value: String(beforeBoth), fixes: staleFactFixes });
        expect(previous).toContain(fixed.value);
    });

    it('translates and corrects both fields when 0239 runs before 0240', async () => {
        // Arrange: neither migration has run yet (numeric order on a live database).
        const { destination, post } = payloadItems();
        const [oldSummary] = previousTexts('destination', 'san-jose', 'summary');
        const [oldContent] = previousWithStaleFragment();
        const { live, destinationRow, postRow } = liveWith({
            summary: String(oldSummary),
            content: oldContent
        });

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts).toMatchObject({ sourcesCorrected: 2 });
        expect(destinationRow).toMatchObject({
            summary: destination.summary.es,
            summaryI18n: destination.summary
        });
        expect(postRow).toMatchObject({ content: post.content.es, contentI18n: post.content });
        // 0240 then finds nothing to rewrite.
        expect(staleFragmentsLeft(destinationRow.summary)).toBe(0);
        expect(staleFragmentsLeft(postRow.content)).toBe(0);
    });

    it('translates and corrects post 10 when 0240 already ran on the database', async () => {
        // Arrange: 0240 already fixed the airport sentence and the San José summary.
        const { destination, post } = payloadItems();
        const afterStaleFix = previousTexts('post', POST_SLUG, 'content').find(
            (text) => staleFragmentsLeft(text) === 0
        );
        if (!afterStaleFix) throw new Error('Missing post-0240 previous text');
        const { live, destinationRow, postRow } = liveWith({
            summary: destination.summary.es,
            content: afterStaleFix
        });

        // Act
        const result = await up(buildCtx(live));

        // Assert
        expect(result.counts).toMatchObject({ sourcesCorrected: 1 });
        expect(destinationRow).toMatchObject({ summaryI18n: destination.summary });
        expect(postRow).toMatchObject({ content: post.content.es, contentI18n: post.content });
    });
});
