/**
 * @file global-setup-i18n.ts
 * @description Vitest global setup that serialises the web translation catalog
 * once per run, so each test file can load a locale lazily (HOS-2809 T-8.3).
 *
 * Before this, `test/setup.ts` imported `trans` from `@repo/i18n/web` in every
 * test file. That pulled ~216 locale JSON modules through the Vite transform
 * per file, whether or not the file rendered any text: about half of the
 * per-file setup time on a non-rendering directory such as `test/lib/api`.
 *
 * Here the catalog is imported ONCE, in the main process, and written as one
 * JSON file per locale into a temporary directory. The directory path reaches
 * the workers through `provide`/`inject`; `test/setup.ts` reads a locale file
 * only the first time a test asks for that locale.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trans } from '@repo/i18n/web';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
    export interface ProvidedContext {
        /** Directory holding `<locale>.json` for every web locale. */
        webI18nCatalogDir: string;
        /** Locales written to `webI18nCatalogDir`. Anything else is not a file. */
        webI18nLocales: readonly string[];
    }
}

let catalogDir: string | undefined;

/**
 * Writes one flattened catalog file per locale and provides its directory.
 *
 * @param project - The Vitest test project receiving the provided values.
 */
export async function setup(project: TestProject): Promise<void> {
    catalogDir = await mkdtemp(join(tmpdir(), 'hospeda-web-i18n-'));
    const locales = Object.keys(trans);
    await Promise.all(
        locales.map((locale) =>
            writeFile(
                join(catalogDir as string, `${locale}.json`),
                JSON.stringify(trans[locale as keyof typeof trans])
            )
        )
    );
    project.provide('webI18nCatalogDir', catalogDir);
    project.provide('webI18nLocales', locales);
}

/**
 * Removes the temporary catalog directory once every test file has finished.
 */
export async function teardown(): Promise<void> {
    if (catalogDir) {
        await rm(catalogDir, { recursive: true, force: true });
        catalogDir = undefined;
    }
}
