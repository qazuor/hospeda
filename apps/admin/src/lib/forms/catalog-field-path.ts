/**
 * Maps a request path of a catalog body (slug, per-locale name, keywords) to the name
 * of the control that edits it.
 */
export function catalogFieldPath(path: string): string {
    return path
        .replace(/^nameI18n$/, 'nameI18n.es')
        .replace(/^(keywordsI18n\.(?:es|en|pt)).+$/, '$1');
}
