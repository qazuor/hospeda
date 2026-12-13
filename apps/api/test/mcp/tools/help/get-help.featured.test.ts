/**
 * HOS-2941 (AC-1, AC-11, AC-12) — `get_help` answers the featured-listing
 * questions of owners with the new guide first, with its full body and the
 * links of its destinations, and without promising a first place.
 *
 * @module test/mcp/tools/help/get-help.featured
 */

import type { Actor } from '@repo/service-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { getHelpTool } from '../../../../src/mcp/tools/help/get-help';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { validateApiEnv } from '../../../../src/utils/env';

const actor = {
    id: '1f2e3d4c-5b6a-4789-8abc-def012345678',
    roles: ['HOST'],
    permissions: [],
    emailVerified: true
} as unknown as Actor;

const ask = (question: string) =>
    runTool({
        definition: getHelpTool,
        actor,
        input: { question },
        context: { channel: 'mcp' }
    });

describe('get_help featured-listing phrases', () => {
    beforeAll(() => {
        validateApiEnv();
    });

    it.each([
        'No pude encontrar una guía sobre cómo mejorar la posición de tu local',
        'cómo salgo primero en la búsqueda',
        'cómo destaco mi local'
    ])('answers "%s" with featured-listing first', async (question) => {
        const outcome = await ask(question);

        expect(outcome.ok).toBe(true);
        const topics = outcome.ok ? outcome.data.topics : [];
        expect(topics[0]?.id).toBe('featured-listing');
        expect(JSON.stringify(topics[0])).not.toMatch(/primer lugar garantizado|al instante/i);
    });
});
