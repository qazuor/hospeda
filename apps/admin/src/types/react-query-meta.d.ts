/**
 * @file react-query-meta.d.ts
 * @description Types the `meta` of every mutation of the admin panel (HOS-3906).
 */

import '@tanstack/react-query';

/**
 * What a mutation can declare. It has to be a type alias: TanStack Query ignores an interface
 * here, because an interface has no index signature.
 */
type AdminMutationMeta = {
    /**
     * `'silent'` when every screen that uses the mutation shows its error by itself, so the
     * global notice stays quiet. Without it, a failed mutation raises the global notice.
     * `test/guards/inline-error-mutations.guard.test.ts` checks both directions.
     */
    readonly errorNotice?: 'silent' | undefined;
};

declare module '@tanstack/react-query' {
    interface Register {
        mutationMeta: AdminMutationMeta;
    }
}
