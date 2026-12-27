/**
 * HOS-3895: the common create page validates the body it is about to send. A
 * page that changes the values inside its mutation hides that change from the
 * validation, which then refuses (or lets through) a body nobody sends.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const routes = resolve(__dirname, '../../src/routes/_authed');
const pages = readdirSync(routes, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => ({ file, source: readFileSync(resolve(routes, file), 'utf8') }))
    .filter(({ source }) => source.includes('<EntityCreatePageBase'));

it('finds the common create pages', () => {
    expect(pages.length).toBeGreaterThanOrEqual(16);
});

it.each(pages)('$file validates the API body and reshapes values only in toPayload', ({
    source
}) => {
    expect(source).toMatch(/zodSchema=\{/);
    // `mutateAsync` may appear in a type (`mutateAsync: (values: …) => Promise`), never as a wrapper.
    expect(source).not.toMatch(/mutateAsync(\(|:\s*(async\s*)?\([^)]*\)\s*=>(?!\s*Promise))/);
});
