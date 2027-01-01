import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const root = new URL('../../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

it('resolves a single Form 1.x core matching the adapter, without migration pins', () => {
    const workspace = read('pnpm-workspace.yaml');
    const dependabot = read('.github/dependabot.yml');
    const lock = read('pnpm-lock.yaml');

    expect(workspace).not.toMatch(/^\s*['"]?@tanstack\/form-core['"]?:/m);
    expect(dependabot).not.toMatch(/dependency-name:\s*['"]?@tanstack\/react-form['"]?\s*$/m);

    const adapter = lock.match(/^ {2}'@tanstack\/react-form@(1\.\d+\.\d+)':$/m)?.[1];
    expect(adapter).toBeDefined();
    const coreVersions = [...lock.matchAll(/^ {2}'@tanstack\/form-core@([^']+)':$/gm)].map(
        ([, version]) => version
    );
    // pnpm records the same core once in packages and once in snapshots.
    expect([...new Set(coreVersions)]).toEqual([adapter]);
});
