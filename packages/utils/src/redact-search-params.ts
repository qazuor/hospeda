/**
 * Hides what a person searched for in a URL before it is written to a log or
 * sent to Sentry (HOS-4222). A search box receives names and emails of people.
 *
 * Shared by the API and the admin panel, so both hide the same parameters.
 *
 * @module utils/redact-search-params
 */

/** The text that replaces the value of a search parameter. */
export const REDACTED_SEARCH_VALUE = '[oculto]';

/**
 * Query parameters whose value is text a person typed, or a contact of somebody,
 * lower case. `apps/api/test/utils/redact-search-params.guard.test.ts` compares
 * this list with the query schemas, so a new parameter cannot be forgotten.
 */
const SEARCH_PARAMS: ReadonlySet<string> = new Set([
    'search',
    'q',
    'query',
    'titlesearch',
    'emailsearch',
    'codesearch',
    'rawquery',
    'email',
    'emails',
    'recipient',
    'recipientuserid',
    'templateid',
    'mail',
    'actorid',
    'targetid',
    'subjectid',
    'eventtype',
    'entity',
    'action',
    'guestemail',
    'customeremail',
    'personalemail',
    'workemail',
    'accountemail',
    'emailcontains',
    'phone',
    'mobilephone',
    'homephone',
    'workphone',
    'whatsapp',
    'name',
    'names',
    'firstname',
    'lastname',
    'displayname',
    'guestname',
    'namecontains',
    'namestartswith',
    'nameendswith',
    'titlecontains',
    'descriptioncontains',
    'biocontains',
    'notecontains',
    'notes',
    'reason'
]);

/**
 * One `name=value` pair after `?`, `&` or the start of the text. A value ends at
 * the next `&`, `#` or white space: hiding too much of a sentence that embeds a
 * URL is better than leaving half of a name.
 */
const QUERY_PAIR = /(^|[?&])([^=&#?\s]+)=([^&#\s]*)/g;

/** Decodes a parameter name, so `%73earch` counts as `search`. */
const decodeName = (name: string): string => {
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
};

/**
 * Replaces the value of every search parameter found in a URL, a query string or
 * a text that embeds a URL. The name stays, so a log still shows that there was
 * a search: `?page=2&search=[oculto]`.
 *
 * Call it on the raw URL, before anything decodes it: a decoded value can carry
 * a space or an `&`, where this function would stop.
 *
 * @param input - `{ value }`, the text to clean.
 * @returns The same text without the searched values.
 *
 * @example
 * ```ts
 * redactSearchParams({ value: '/api/v1/admin/users?page=2&search=ana%40example.com' });
 * // => '/api/v1/admin/users?page=2&search=[oculto]'
 * ```
 */
export function redactSearchParams({ value }: { readonly value: string }): string {
    return value.replace(QUERY_PAIR, (pair, separator: string, name: string) =>
        SEARCH_PARAMS.has(decodeName(name).toLowerCase())
            ? `${separator}${name}=${REDACTED_SEARCH_VALUE}`
            : pair
    );
}
