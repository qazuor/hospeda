// turbo-inputs: package-internal (the fixtures it scans live in packages/seed)
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * HOS-3211 guard. Owner rule: a locality is never «pueblo» / «pueblito» unless the word is part
 * of a proper name or means «people». Scans every string of the posts and destinations that the
 * seed ships (curated posts, demo posts, destination fixtures with their en/pt translations).
 */
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const DIRECTORIES = [
    'data-migrations/data/real-blog-posts',
    'data/post',
    'data/destination'
] as const;

const OFFENDING = /\bpueb(?:lo|lito)s?\b/gi;

/** Phrases where the word is legitimate. Each is a proper name or the «people» sense. */
const ALLOWED = [
    /Pueblo (?:Liebig|General Belgrano|Belgrano|Nuevo)\b/g,
    /pueblos originarios/gi,
    /mueven al pueblo/gi,
    // A whole-string keyword that is the lowercase proper name «Pueblo Liebig».
    /^pueblo liebig$/g
] as const;

interface Hit {
    readonly file: string;
    readonly path: string;
    readonly context: string;
}

function collect({ node, file, at }: { node: unknown; file: string; at: string }): Hit[] {
    if (typeof node === 'string') {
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

function scan(): { readonly files: number; readonly hits: Hit[] } {
    const hits: Hit[] = [];
    let files = 0;
    for (const directory of DIRECTORIES) {
        const absolute = path.join(SRC, directory);
        for (const file of readdirSync(absolute).filter((name) => name.endsWith('.json'))) {
            files += 1;
            const json: unknown = JSON.parse(readFileSync(path.join(absolute, file), 'utf-8'));
            hits.push(...collect({ node: json, file: `${directory}/${file}`, at: '' }));
        }
    }
    return { files, hits };
}

describe('HOS-3211 locality wording guard', () => {
    it('scans the curated posts, the demo posts and the destinations', () => {
        // Act
        const { files } = scan();

        // Assert
        expect(files).toBeGreaterThan(50);
    });

    it('never calls a locality «pueblo» or «pueblito» in a post or a destination', () => {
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
            lowercaseName: 'Un pueblo nuevo y un pueblo liebig.'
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
