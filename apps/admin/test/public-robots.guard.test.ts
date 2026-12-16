/**
 * @file public-robots.guard.test.ts
 * @description The admin panel must never be indexed, in any environment
 * (HOS-3074). `public/robots.txt` is served verbatim, so it must disallow
 * everything for every user-agent.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const body = readFileSync(resolve(__dirname, '../public/robots.txt'), 'utf8');
const directives = body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

describe('admin public/robots.txt', () => {
    it('declares exactly User-agent: * with Disallow: /', () => {
        expect(directives).toEqual(['User-agent: *', 'Disallow: /']);
    });

    it('never allows anything', () => {
        expect(body).not.toMatch(/^\s*Allow:/im);
        expect(body).not.toMatch(/^\s*Disallow:\s*$/im);
    });
});
