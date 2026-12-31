/**
 * HOS-4549 — inventory of everything that can leave a listing PUBLISHED. The
 * unanswered-offer control lives in PB1, so a new writer of the publication status
 * must be looked at and listed here: either it goes through PB1, or it can only
 * publish a listing that existing coverage already permits.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../../..');
const SOURCES = [
    'apps/api/src',
    'packages/verticals/src',
    'packages/service-core/src',
    'packages/db/src/models'
];

/** Every caller of `setPublicationStatus`, and how it stands against the offer. */
const CALLERS: Readonly<Record<string, string>> = {
    'apps/api/src/utils/listing-publication/ports.ts': 'port adapter, decides nothing',
    'packages/verticals/src/publication/publish-listing.ts': 'PB1: applies the offer control',
    'packages/verticals/src/publication/coverage-recalculation.ts':
        'restores only within the limit a covered plan declares',
    'packages/verticals/src/publication/lift-moderation.ts': 'publishes only when covered',
    'packages/verticals/src/publication/archive-inactive-listing.ts': 'never to PUBLISHED',
    'packages/verticals/src/publication/moderate-listing.ts': 'never to PUBLISHED',
    'packages/verticals/src/publication/purge-inactive-listing.ts': 'never to PUBLISHED',
    'packages/verticals/src/publication/purge-listing.ts': 'never to PUBLISHED',
    'packages/verticals/src/publication/reactivate-listing.ts': 'ARCHIVED to DRAFT',
    'packages/verticals/src/publication/unpublish-listing.ts': 'PUBLISHED to DRAFT'
};

function files(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) return files(path);
        return /\.tsx?$/.test(entry.name) ? [path] : [];
    });
}

const sources = SOURCES.flatMap((source) => files(join(ROOT, source))).map((path) => ({
    path: relative(ROOT, path),
    text: readFileSync(path, 'utf8')
}));

describe('writers of the publication status', () => {
    it('are exactly the inventoried callers', () => {
        const callers = sources
            .filter(({ text }) => /\.setPublicationStatus\(/.test(text))
            .map(({ path }) => path)
            .sort();
        expect(callers).toEqual(Object.keys(CALLERS).sort());
    });

    it('nobody writes the column directly through the query builder', () => {
        const direct = sources
            .filter(({ text }) => /\.set\(\{[^}]*\bpublicationStatus\b/.test(text))
            .map(({ path }) => path);
        expect(direct).toEqual([]);
    });
});
