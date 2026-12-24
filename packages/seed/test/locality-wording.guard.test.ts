// turbo-inputs: package-internal (the fixtures it scans live in packages/seed)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * HOS-3211 / HOS-3220 guard. Owner rule: a locality is never «pueblo» / «pueblito» unless the
 * word is part of a proper name or means «people». Scans every string of the fixtures the seed
 * ships that a visitor can read: curated posts, demo posts, destinations, points of interest,
 * catalog features, accommodations (one folder per destination), events and bookmarks, with
 * their en/pt translations. The visitor-facing i18n locale files are scanned too (es, en, pt).
 * URL strings are skipped: a source link such as `.../pueblo-liebig` is not visitor text.
 */
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const I18N_LOCALES = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../i18n/src/locales'
);
const DIRECTORIES = [
    'data-migrations/data/real-blog-posts',
    'data/post',
    'data/destination',
    'data/pointOfInterest',
    'data/feature',
    'data/event',
    'data/bookmark'
] as const;
const ACCOMMODATION_ROOT = 'data/accommodation';

const OFFENDING = /\bpueb(?:lo|lito)s?\b/gi;

/** Phrases where the word is legitimate. Each is a proper name or the «people» sense. */
const ALLOWED = [
    /Pueblo (?:Liebig|General Belgrano|Belgrano|Nuevo)\b/g,
    /pueblos originarios/gi,
    /mueven al pueblo/gi,
    // A whole-string keyword that is the lowercase proper name «Pueblo Liebig», optionally
    // prefixed by lowercase words («municipalidad pueblo liebig»).
    /^(?:[a-z]+ )*pueblo liebig$/g
] as const;

interface Hit {
    readonly file: string;
    readonly path: string;
    readonly context: string;
}

function collect({ node, file, at }: { node: unknown; file: string; at: string }): Hit[] {
    if (typeof node === 'string') {
        if (/^https?:\/\//.test(node)) return [];
        const stripped = ALLOWED.reduce((text, allowed) => text.replace(allowed, ' '), node);
        return [...stripped.matchAll(OFFENDING)].map((match) => ({
            file,
            path: at,
            context: stripped.slice(Math.max(0, (match.index ?? 0) - 30), (match.index ?? 0) + 40)
        }));
    }
    if (Array.isArray(node)) {
        return node.flatMap((item, index) => collect({ node: item, file, at: `${at}[${index}]` }));
    }
    if (node !== null && typeof node === 'object') {
        return Object.entries(node).flatMap(([key, value]) =>
            collect({ node: value, file, at: `${at}.${key}` })
        );
    }
    return [];
}

function scanDirectory({
    root,
    directory
}: {
    readonly root: string;
    readonly directory: string;
}): { readonly files: number; readonly hits: Hit[] } {
    const hits: Hit[] = [];
    let files = 0;
    const absolute = path.join(root, directory);
    for (const file of readdirSync(absolute).filter((name) => name.endsWith('.json'))) {
        files += 1;
        const json: unknown = JSON.parse(readFileSync(path.join(absolute, file), 'utf-8'));
        hits.push(...collect({ node: json, file: `${directory}/${file}`, at: '' }));
    }
    return { files, hits };
}

function scan(): { readonly files: number; readonly hits: Hit[] } {
    const accommodationFolders = readdirSync(path.join(SRC, ACCOMMODATION_ROOT), {
        withFileTypes: true
    })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${ACCOMMODATION_ROOT}/${entry.name}`);
    const results = [
        ...[...DIRECTORIES, ...accommodationFolders].map((directory) =>
            scanDirectory({ root: SRC, directory })
        ),
        ...['es', 'en', 'pt'].map((locale) =>
            scanDirectory({ root: I18N_LOCALES, directory: locale })
        )
    ];
    return {
        files: results.reduce((total, result) => total + result.files, 0),
        hits: results.flatMap((result) => result.hits)
    };
}

describe('HOS-3211 + HOS-3220 locality wording guard', () => {
    it('scans posts, destinations, POIs, features, accommodations, events, bookmarks and i18n', () => {
        // Act
        const { files } = scan();

        // Assert
        expect(files).toBeGreaterThan(1000);
    });

    it('never calls a locality «pueblo» or «pueblito» in any visitor-facing seed fixture or locale file', () => {
        // Act
        const { hits } = scan();

        // Assert
        expect(hits).toEqual([]);
    });

    it('still flags the offending wording, so the allowlist cannot swallow it', () => {
        // Arrange
        const sample = {
            ok: 'Pueblo Liebig, los pueblos originarios y lo que mueven al pueblo.',
            bad: 'Un pueblo tranquilo y un pueblito de la costa.',
            lowercaseName: 'Un pueblo nuevo y un pueblo liebig.',
            tag: 'municipalidad pueblo liebig',
            url: 'https://example.com/el-pueblo-que-convoca'
        };

        // Act
        const hits = collect({ node: sample, file: 'sample', at: '' });

        // Assert
        expect(hits.map((hit) => hit.path)).toEqual([
            '.bad',
            '.bad',
            '.lowercaseName',
            '.lowercaseName'
        ]);
    });
});
