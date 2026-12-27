import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('has no legacy toast implementation, re-export or dependency', () => {
    const src = new URL('../../src/', import.meta.url);
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
        .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
        .map((path) => new URL(path, src));
    files.push(new URL('../../package.json', import.meta.url));
    files.push(new URL('../../../../pnpm-lock.yaml', import.meta.url));

    const offenders = files.filter((file) =>
        /@pablotheblink\/flashyjs|use-flashy-toast|useFlashyToast/.test(readFileSync(file, 'utf8'))
    );
    expect(offenders.map((file) => fileURLToPath(file))).toEqual([]);
});
