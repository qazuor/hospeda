/**
 * @file load-change-listing-kind-form.ts
 * @description The form of "change what I chose" travels apart (HOS-55): most
 * owners never open it. Its own module so a test can make the download fail.
 */

/**
 * Downloads the form.
 *
 * @returns The module, shaped for `React.lazy`
 */
export function loadChangeListingKindForm() {
    return import('./ChangeListingKindForm').then((module) => ({
        default: module.ChangeListingKindForm
    }));
}
