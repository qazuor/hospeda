/**
 * AC:B3:42: the test-only payment fake cannot enter production source.
 *
 * The static half (TEST:B3:44, no production file under any workspace `src` imports
 * `@repo/payments/fake` or `/fake-server`) moved to `scripts/check-package-scanners.ts`,
 * rule `payments-fake-never-in-production` (HOS-2808 T-7.4). This file keeps the runtime
 * half: it imports the entry points, which a text scan cannot do.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('TEST:B3:44 fake subpath boundary', () => {
    it('exports the fake only from its own package subpath', async () => {
        const main = await import('../src/index');
        const fake = await import('../src/fake/index');
        const fakeServer = await import('../src/fake-server/index');
        expect('FakePaymentProvider' in main).toBe(false);
        expect('startFakeProviderServer' in main).toBe(false);
        expect(typeof fake.FakePaymentProvider).toBe('function');
        expect(typeof fakeServer.startFakeProviderServer).toBe('function');
        const manifest = JSON.parse(
            readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')
        ) as { readonly exports: Readonly<Record<string, unknown>> };
        expect(manifest.exports['./fake']).toBeDefined();
        expect(manifest.exports['./fake-server']).toBeDefined();
    });
});
