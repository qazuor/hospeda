/**
 * @file platform-ops-cron.test.ts
 * @description Source-based tests for the cron jobs admin page: it left
 * /billing/cron in SPEC-156 PR-2 (T-022) and lives at /plataforma/tareas since
 * HOS-4234. Confirms the route registration at that path.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const cronSrc = readFileSync(
    resolve(__dirname, '../../src/routes/_authed/plataforma/tareas.tsx'),
    'utf8'
);

describe('plataforma/tareas.tsx (T-022)', () => {
    it('registers the new route path', () => {
        expect(cronSrc).toContain("createFileRoute('/_authed/plataforma/tareas')");
    });
});
