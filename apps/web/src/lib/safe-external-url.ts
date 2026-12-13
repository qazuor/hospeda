/**
 * @file safe-external-url.ts
 * @description Scheme allow-list for user-authored outbound links.
 *
 * The implementation lives in `@repo/schemas` next to `SAFE_EXTERNAL_URL_SCHEMES`
 * (the write-side validator reads the same list) so the API can apply the very
 * same "is this link renderable" rule the page does, e.g. before it counts a
 * ticket tap (HOS-2187). This module only re-exports it: there is one
 * implementation, not one per app.
 */

export { resolveSafeExternalUrl } from '@repo/schemas';
