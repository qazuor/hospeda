/**
 * @file rules-retired-files.ts
 * @description The retired-file rules of `check:web-retired-surfaces` (HOS-2808 T-7.3): retired
 * account primitives, the legacy listing media section and the legacy mobile menu triggers.
 * Each keeps its original header. Retired names are spelled by concatenation where a scanner
 * of `scripts/` could read them as a live use.
 */

import { relativeTo } from '../package-scanners/core.js';
import type { WebContractRule } from './runner.js';

/** `apps/web/src`. */
export const WEB_SRC = 'apps/web/src';

// ---------------------------------------------------------------------------------------
// retired-account-primitives
// ---------------------------------------------------------------------------------------

/**
 * HOS-2416 AC-2 / HOS-2508, from `apps/web/test/static-guards/retired-account-primitives.guard.test.ts`:
 * the legacy account primitives the kit replaced are deleted, and nothing under `src` imports
 * them again. A file that comes back under the same name fails; an import of it (or of a copy
 * re-added elsewhere under the same name) fails.
 */
export const RETIRED_ACCOUNT_PRIMITIVES: Readonly<Record<string, string>> = {
    'components/account/AccountPageHeader.astro': 'AccountPageHeader',
    'components/account/AccountSectionCard.astro': 'AccountSectionCard',
    'components/account/AccountEmptyState.astro': 'AccountEmptyState',
    'components/account/AccountEmptyState.tsx': 'AccountEmptyState',
    'components/account/AccountEmptyState.module.css': 'AccountEmptyState',
    'components/account/AccountPagination.astro': 'AccountPagination',
    'components/account/EditableContentCard.astro': 'EditableContentCard',
    'components/host/editor/ActionBar.client.tsx': 'ActionBar',
    'components/host/editor/SocialNetworksSection.client.tsx': 'SocialNetworksSection'
};

/** The import-or-compose pattern of the retired primitives. */
export function retiredPrimitiveImport(): RegExp {
    const names = [...new Set(Object.values(RETIRED_ACCOUNT_PRIMITIVES))];
    return new RegExp(
        `(?:from|import|composes:[^;]*from)\\s*['"][^'"]*/(?:${names.join('|')})(?:\\.[\\w.]+)?['"]`
    );
}

const accountPrimitivesRule: WebContractRule = {
    id: 'retired-account-primitives',
    origin: 'apps/web/test/static-guards/retired-account-primitives.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        for (const file of Object.keys(RETIRED_ACCOUNT_PRIMITIVES)) {
            if (tree.exists(`${WEB_SRC}/${file}`)) out.push(`${file}: must stay deleted`);
        }
        const files = tree
            .walk({ dir: WEB_SRC })
            .filter((file) => /\.(ts|tsx|astro|css)$/.test(file));
        // The original scanned an `it` over a live walk; an emptied src would pass vacuously.
        if (files.length === 0) out.push(`${WEB_SRC}: no source file scanned`);
        const importOf = retiredPrimitiveImport();
        for (const file of files) {
            if (importOf.test(tree.read(file))) out.push(`${file}: imports a retired primitive`);
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// no-legacy-listing-media-section
// ---------------------------------------------------------------------------------------

/**
 * HOS-2495 (AC-20), from `apps/web/test/static-guards/no-legacy-listing-media-section.test.ts`:
 * accommodation, venue and experience edit their photos with ONE component,
 * `host/editor/PhotoSection.client.tsx`. The venue/experience-only `MediaSection` and its
 * hooks were deleted; this keeps a second photo editor from coming back, which is how the two
 * drifted apart (a flat 30 cap on one side, the plan cap on the other).
 *
 * What it checks: none of the five legacy files exists; no file under `src` imports them or
 * renders `<MediaSection`; both `fotos.astro` routes render `PhotoSection` with a `vertical`.
 *
 * What it cannot see: a NEW photo editor under another name. The `fotos.astro` check is what
 * catches that for the two routes that matter.
 */
const MEDIA = 'Media' + 'Section';
export const LEGACY_MEDIA_FILES = [
    `components/listing/editor/${MEDIA}.client.tsx`,
    'components/listing/editor/use-listing-media.ts',
    'components/listing/editor/use-listing-media-upload.ts',
    'components/listing/editor/listing-media-upload.ts',
    'components/listing/editor/media-section-helpers.ts'
] as const;

/** An import of a legacy module, or a render of the legacy component. */
export const LEGACY_MEDIA_USE = new RegExp(
    `from\\s+['"][^'"]*\\/(?:${MEDIA}\\.client|use-listing-media(?:-upload)?|listing-media-upload|media-section-helpers)['"]|<${MEDIA}\\b`
);

const PHOTO_ROUTES = [
    'pages/[lang]/mi-cuenta/propiedades/[id]/editar/fotos.astro',
    'pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/fotos.astro'
] as const;

const legacyMediaRule: WebContractRule = {
    id: 'no-legacy-listing-media-section',
    origin: 'apps/web/test/static-guards/no-legacy-listing-media-section.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        const files = tree.walk({ dir: WEB_SRC }).filter((file) => /\.(ts|tsx|astro)$/.test(file));
        if (files.length <= 500) out.push(`scanned ${files.length} file(s), expected > 500`);
        for (const file of LEGACY_MEDIA_FILES) {
            if (tree.exists(`${WEB_SRC}/${file}`)) out.push(`${file}: must not exist`);
        }
        for (const file of files) {
            if (LEGACY_MEDIA_USE.test(tree.read(file))) {
                out.push(
                    `${relativeTo({ base: WEB_SRC, path: file })}: uses the legacy media section`
                );
            }
        }
        for (const route of PHOTO_ROUTES) {
            const source = tree.read(`${WEB_SRC}/${route}`);
            if (
                !/import\s+\{\s*PhotoSection\s*\}\s+from\s+['"][^'"]*\/host\/editor\/PhotoSection\.client['"]/.test(
                    source
                )
            ) {
                out.push(`${route}: must import the shared PhotoSection`);
            }
            if (!/<PhotoSection\b[^>]*\bvertical=/.test(source)) {
                out.push(`${route}: PhotoSection must get a vertical`);
            }
            if (!/<PhotoSection\b[^>]*\blistingId=/.test(source)) {
                out.push(`${route}: PhotoSection must get a listingId`);
            }
        }
        return out;
    }
};

// ---------------------------------------------------------------------------------------
// no-legacy-mobile-menu-triggers
// ---------------------------------------------------------------------------------------

/**
 * HOS-2756 AC-8/AC-9, from `apps/web/test/static-guards/no-legacy-mobile-menu-triggers.guard.test.ts`:
 * below the header breakpoints there is ONE «Menú» trigger (`data-main-menu-trigger`). The
 * avatar sheet trigger and both hamburgers are gone, and nothing under `src` may bring them
 * back.
 */
const MT = 'mobile-' + 'toggle';
export const LEGACY_TRIGGERS = [
    `data-${MT}`,
    `data-account-${MT}`,
    'data-account-sheet-' + 'trigger',
    `'${MT}'`,
    `"${MT}"`,
    `'account-${MT}'`,
    `"account-${MT}"`,
    'mobile-menu:' + 'toggle'
] as const;

const mobileTriggersRule: WebContractRule = {
    id: 'no-legacy-mobile-menu-triggers',
    origin: 'apps/web/test/static-guards/no-legacy-mobile-menu-triggers.guard.test.ts',
    check: ({ tree }) => {
        const out: string[] = [];
        const files = tree
            .walk({ dir: WEB_SRC })
            .filter((file) => /\.(astro|tsx?|jsx?|css|mjs)$/.test(file));
        if (files.length <= 500) out.push(`scanned ${files.length} file(s), expected > 500`);
        for (const needle of LEGACY_TRIGGERS) {
            for (const file of files) {
                if (tree.read(file).includes(needle)) {
                    out.push(`${relativeTo({ base: WEB_SRC, path: file })}: has ${needle}`);
                }
            }
        }
        const menu = tree.read(`${WEB_SRC}/components/shared/navigation/MainMenu.client.tsx`);
        if (!menu.includes('data-main-menu-trigger')) {
            out.push('MainMenu.client.tsx: the one trigger (data-main-menu-trigger) is missing');
        }
        return out;
    }
};

/** The retired-file rules. */
export const RETIRED_FILE_RULES: readonly WebContractRule[] = [
    accountPrimitivesRule,
    legacyMediaRule,
    mobileTriggersRule
];
