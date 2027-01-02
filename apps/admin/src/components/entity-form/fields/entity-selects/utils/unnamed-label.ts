import { defaultLocale, trans } from '@repo/i18n';

/** Text of an option nobody gave a name to. An option never reads as an id. */
export const unnamedOptionLabel = (key = 'admin-common.entityRef.unnamedRecord.option'): string =>
    trans[defaultLocale as keyof typeof trans]?.[key] ?? key;

/** The same for a person. */
export const unnamedUserLabel = (): string =>
    unnamedOptionLabel('admin-common.entityRef.types.user.unnamed');
