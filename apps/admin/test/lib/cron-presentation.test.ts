import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cronJobDescription } from '@/lib/cron-presentation';

const manifest = readFileSync(
    resolve(__dirname, '../../../api/src/cron/schedules.manifest.ts'),
    'utf8'
);
const names = [...manifest.matchAll(/^ {8}name: '([^']+)'/gm)].map((match) => match[1] as string);

describe('cronJobDescription', () => {
    it('describes in Spanish every job of the manifest', () => {
        expect(names.length).toBeGreaterThan(80);
        expect(
            names.filter((name) => cronJobDescription({ name }) === 'Tarea sin descripción')
        ).toEqual([]);
    });

    it('never shows a key for an unknown job', () => {
        expect(cronJobDescription({ name: 'not-a-job' })).toBe('Tarea sin descripción');
    });
});
