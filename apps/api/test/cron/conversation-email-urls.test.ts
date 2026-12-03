/**
 * Tests for the conversation email link builders (HOS-2769).
 *
 * The notification cron used to link to `/es/mensajes/{id}` and
 * `/guest/messages/{id}`, which have no page in apps/web, so every "Ver
 * conversación" button opened a 404. Besides pinning each URL, these tests
 * resolve every built path against `apps/web/src/pages` the way Astro's
 * file router does, so a link to a page that does not exist fails here.
 */

import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    buildConversationEmailUrl,
    type ConversationEmailAudience,
    resolveConversationEmailLocale
} from '../../src/cron/jobs/conversation-email-urls';

const SITE = 'https://hospeda.com.ar';
const CONVERSATION_ID = 'fd8d8f12-11e9-47a7-b8d7-8083a774af14';

const WEB_PAGES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/src/pages');

/** One `[param]` entry of a directory, for a segment with no literal match. */
function findDynamicEntry(input: {
    readonly dir: string;
    readonly asFile: boolean;
}): string | null {
    const entries = readdirSync(input.dir, { withFileTypes: true });
    const match = entries.find((entry) =>
        input.asFile
            ? entry.isFile() && /^\[[^.\]]+\]\.astro$/.test(entry.name)
            : entry.isDirectory() && /^\[[^.\]]+\]$/.test(entry.name)
    );
    return match ? match.name : null;
}

/**
 * Resolves a URL path to an Astro page file, preferring literal segments over
 * `[param]` ones like Astro does. Returns null when no page serves the path.
 */
function resolveAstroPage(input: { readonly pathname: string }): string | null {
    const segments = input.pathname.split('/').filter(Boolean);
    let dir = WEB_PAGES_DIR;

    for (const [index, segment] of segments.entries()) {
        const isLast = index === segments.length - 1;
        if (isLast) {
            const literalFile = join(dir, `${segment}.astro`);
            if (existsSync(literalFile)) return literalFile;
            const literalIndex = join(dir, segment, 'index.astro');
            if (existsSync(literalIndex)) return literalIndex;
            const dynamicFile = findDynamicEntry({ dir, asFile: true });
            if (dynamicFile) return join(dir, dynamicFile);
            const dynamicDir = findDynamicEntry({ dir, asFile: false });
            if (dynamicDir && existsSync(join(dir, dynamicDir, 'index.astro'))) {
                return join(dir, dynamicDir, 'index.astro');
            }
            return null;
        }
        const literalDir = join(dir, segment);
        if (existsSync(literalDir)) {
            dir = literalDir;
            continue;
        }
        const dynamicDir = findDynamicEntry({ dir, asFile: false });
        if (!dynamicDir) return null;
        dir = join(dir, dynamicDir);
    }
    return null;
}

const AUDIENCES: readonly ConversationEmailAudience[] = [
    'owner',
    'registered-guest',
    'anonymous-guest'
];

describe('buildConversationEmailUrl', () => {
    it('links the owner to the host inbox thread', () => {
        // Arrange / Act
        const { url } = buildConversationEmailUrl({
            siteUrl: SITE,
            locale: 'es',
            audience: 'owner',
            conversationId: CONVERSATION_ID
        });

        // Assert
        expect(url).toBe(`${SITE}/es/mi-cuenta/consultas-propietario/${CONVERSATION_ID}/`);
    });

    it('links a registered guest to the guest inbox thread', () => {
        const { url } = buildConversationEmailUrl({
            siteUrl: SITE,
            locale: 'es',
            audience: 'registered-guest',
            conversationId: CONVERSATION_ID
        });

        expect(url).toBe(`${SITE}/es/mi-cuenta/consultas/${CONVERSATION_ID}/`);
    });

    it('sends an anonymous guest to request a fresh access link, never the conversation id', () => {
        const { url } = buildConversationEmailUrl({
            siteUrl: SITE,
            locale: 'es',
            audience: 'anonymous-guest',
            conversationId: CONVERSATION_ID
        });

        expect(url).toBe(`${SITE}/es/guest/messages/request-access/`);
        expect(url).not.toContain(CONVERSATION_ID);
    });

    it('uses the conversation locale', () => {
        const { url } = buildConversationEmailUrl({
            siteUrl: SITE,
            locale: 'pt',
            audience: 'owner',
            conversationId: CONVERSATION_ID
        });

        expect(url).toBe(`${SITE}/pt/mi-cuenta/consultas-propietario/${CONVERSATION_ID}/`);
    });

    it('tolerates a trailing slash on the site URL', () => {
        const { url } = buildConversationEmailUrl({
            siteUrl: `${SITE}/`,
            locale: 'es',
            audience: 'registered-guest',
            conversationId: CONVERSATION_ID
        });

        expect(url).toBe(`${SITE}/es/mi-cuenta/consultas/${CONVERSATION_ID}/`);
    });

    it.each(AUDIENCES)('builds a %s link that an existing web page serves', (audience) => {
        // Arrange
        const { url } = buildConversationEmailUrl({
            siteUrl: SITE,
            locale: 'en',
            audience,
            conversationId: CONVERSATION_ID
        });

        // Act
        const page = resolveAstroPage({ pathname: new URL(url).pathname });

        // Assert
        expect(page, `no page in apps/web/src/pages serves ${url}`).not.toBeNull();
    });

    it('the page check rejects the old broken links', () => {
        expect(resolveAstroPage({ pathname: `/es/mensajes/${CONVERSATION_ID}/` })).toBeNull();
        expect(resolveAstroPage({ pathname: `/guest/messages/${CONVERSATION_ID}` })).toBeNull();
    });
});

describe('resolveConversationEmailLocale', () => {
    it.each([
        ['es', 'es'],
        ['en', 'en'],
        ['pt', 'pt'],
        [null, 'es'],
        [undefined, 'es'],
        ['fr', 'es']
    ] as const)('maps %s to %s', (stored, expected) => {
        expect(resolveConversationEmailLocale({ locale: stored }).locale).toBe(expected);
    });
});
