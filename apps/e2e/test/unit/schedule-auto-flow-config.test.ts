import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('uses the Playwright server URLs instead of targeting development ports', () => {
    const spec = readFileSync(
        new URL('../../tests/newsletter/schedule-auto-flow.spec.ts', import.meta.url),
        'utf8'
    );

    expect(spec).toMatch(
        /import\s*\{[^}]*ADMIN_BASE_URL[^}]*API_BASE_URL[^}]*\}\s*from ['"]\.\.\/\.\.\/playwright\.config\.ts['"]/
    );
    expect(spec).not.toMatch(/localhost:\d+/);
});
