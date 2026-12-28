/**
 * HOS-3636: the texts of the retired social publishing module must stay out of the three
 * languages, and the validation messages of the enums that are still in use must stay in.
 */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { namespaces } from '../src/config';
import enAdminPages from '../src/locales/en/admin-pages.json';
import enValidation from '../src/locales/en/validation.json';
import esAdminPages from '../src/locales/es/admin-pages.json';
import esValidation from '../src/locales/es/validation.json';
import ptAdminPages from '../src/locales/pt/admin-pages.json';
import ptValidation from '../src/locales/pt/validation.json';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../src/locales');

const LANGUAGES = [
    { locale: 'es', validation: esValidation, adminPages: esAdminPages },
    { locale: 'en', validation: enValidation, adminPages: enAdminPages },
    { locale: 'pt', validation: ptValidation, adminPages: ptAdminPages }
] as const;

/** Enums that outlive the module because the kept tables still use them. */
const KEPT_ENUMS = [
    'socialApprovalStatus',
    'socialAssetSource',
    'socialMediaType',
    'socialPlatform',
    'socialPostStatus',
    'socialPublishFormat',
    'socialPublishResultStatus',
    'socialRecurrenceType',
    'socialSource'
] as const;

/** Keys of `branch` that start with `prefix` followed by a capital letter. */
const retiredKeys = ({ branch, prefix }: { readonly branch: object; readonly prefix: string }) =>
    Object.keys(branch).filter((key) => new RegExp(`^${prefix}[A-Z]`).test(key));

describe('texts of the retired social publishing module (HOS-3636)', () => {
    it.each(LANGUAGES)('has no entity validation branch in $locale', ({ validation }) => {
        expect(validation.admin.search).toBeTypeOf('object');
        expect(retiredKeys({ branch: validation, prefix: 'social' })).toEqual([]);
        expect(retiredKeys({ branch: validation.admin.search, prefix: 'social' })).toEqual([]);
    });

    it.each(LANGUAGES)('has no permission category label in $locale', ({ adminPages }) => {
        const { categories } = adminPages.access.permissions;

        expect(categories.USER).toMatch(/\S/);
        expect(retiredKeys({ branch: categories, prefix: 'SOCIAL_' })).toEqual([]);
    });

    it.each(LANGUAGES)('has no social namespace in $locale', ({ locale }) => {
        const files = readdirSync(join(LOCALES_DIR, locale));

        expect(namespaces).not.toContain('social');
        expect(files).toContain('validation.json');
        expect(files).not.toContain('social.json');
    });

    it.each(LANGUAGES)('keeps the message of every enum still in use in $locale', ({
        validation
    }) => {
        const enums: Readonly<Record<string, { readonly invalid?: string } | undefined>> =
            validation.enums;

        for (const name of KEPT_ENUMS) {
            expect(enums[name]?.invalid, name).toEqual(expect.stringMatching(/\S/));
        }
    });
});
