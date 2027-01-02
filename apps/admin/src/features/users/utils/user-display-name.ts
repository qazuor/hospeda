import type { TranslationKey } from '@repo/i18n';

interface NamedUser {
    readonly displayName?: string | null;
    readonly firstName?: string | null;
    readonly lastName?: string | null;
    readonly email?: string | null;
}

/**
 * What a person is called on their own pages: their name, their email when they have none,
 * and words saying so when there is neither. Never an id or a slug.
 */
export function userDisplayName({
    user,
    t
}: {
    readonly user: NamedUser | undefined;
    readonly t: (key: TranslationKey) => string;
}): string {
    return (
        user?.displayName?.trim() ||
        [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() ||
        user?.email?.trim() ||
        t('admin-common.entityRef.types.user.unnamed')
    );
}
