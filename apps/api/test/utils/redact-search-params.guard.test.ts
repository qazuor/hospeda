/**
 * Every admin query parameter that takes free text is either hidden from the
 * logs or declared here as not personal (HOS-4222).
 *
 * The parameters come from the schemas the admin routes validate their query
 * with, so a new one fails this test until somebody decides about it.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as schemas from '@repo/schemas';
import { redactSearchParams } from '@repo/utils';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/** Free text that never names a person. Keep it short: hiding is the safe choice. */
const NOT_PERSONAL: ReadonlySet<string> = new Set([
    'vertical', // Billing vertical key.
    'sort',
    'sortBy',
    'context',
    'city',
    'categories',
    'type',
    'key',
    'scenarioId',
    'slug',
    'utmCampaign',
    'tagIds',
    'roles',
    'authProvider',
    'entityIds',
    'publicId',
    // A digest of 64 hexadecimal digits the API gave (HOS-4051).
    'occupancyToken',
    'templateId'
]);

/** Text formats that cannot carry what a person typed. */
const CLOSED_FORMATS: ReadonlySet<string> = new Set(['uuid', 'date', 'date-time', 'time']);

const ROUTES = resolve(import.meta.dirname, '../../src/routes');

/** Names that say the text is a search, a contact or the name of a person. */
const PERSONAL_NAME =
    /(?:email|emails|phone|whatsapp|search|contains)$|^(?:q|query|(?:first|last|display|guest)?name)$/i;

/** Names of the schemas the admin routes validate their query with. */
const schemaNames = new Set([
    ...Object.keys(schemas).filter((name) => /adminSearch.*Schema$/i.test(name)),
    ...readdirSync(ROUTES, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts') && /(?:^|[\\/])admin/.test(file))
        .flatMap((file) =>
            [...readFileSync(resolve(ROUTES, file), 'utf8').matchAll(/requestQuery:\s*(\w+)/g)].map(
                ([, name]) => name as string
            )
        )
]);

interface JsonProperty {
    readonly type?: string | readonly string[];
    readonly format?: string;
    readonly enum?: readonly unknown[];
    readonly const?: unknown;
    readonly anyOf?: readonly JsonProperty[];
}

/** Whether a parameter accepts text somebody can type freely. */
const isFreeText = (property: JsonProperty): boolean =>
    property.anyOf?.some(isFreeText) ??
    (property.type === 'string' &&
        property.enum === undefined &&
        property.const === undefined &&
        !CLOSED_FORMATS.has(property.format ?? ''));

/** Free-text parameters of some schemas, each with the first one that has it. */
function readFreeText(names: Iterable<string>) {
    const params = new Map<string, string>();
    let read = 0;
    for (const name of names) {
        const schema = (schemas as Record<string, unknown>)[name];
        if (!(schema instanceof z.ZodType)) continue;
        const { properties } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as {
            readonly properties?: Readonly<Record<string, JsonProperty>>;
        };
        if (!properties) continue;
        read++;
        for (const [param, property] of Object.entries(properties)) {
            if (isFreeText(property) && !params.has(param)) params.set(param, name);
        }
    }
    return { params, read };
}

const { params: freeText, read: readSchemas } = readFreeText(schemaNames);

const isHidden = (param: string) =>
    !redactSearchParams({ value: `/x?${param}=ana` }).includes('ana');

describe('searched text of the admin routes (HOS-4222)', () => {
    it('reads the query schemas of the admin routes', () => {
        expect(readSchemas).toBeGreaterThan(50);
        expect(freeText.has('search')).toBe(true);
    });

    it('hides every free-text parameter that is not declared as not personal', () => {
        const undecided = [...freeText].filter(
            ([param]) => !isHidden(param) && !NOT_PERSONAL.has(param)
        );

        expect(undecided).toEqual([]);
    });

    it('hides every search, contact or person name of any other query schema', () => {
        const { params, read } = readFreeText(
            Object.keys(schemas).filter((name) => /(?:Search|Query|Filters?)\w*Schema$/.test(name))
        );

        expect(read).toBeGreaterThan(100);
        expect(
            [...params].filter(([param]) => PERSONAL_NAME.test(param) && !isHidden(param))
        ).toEqual([]);
    });

    it('declares nothing that is hidden or gone', () => {
        expect(
            [...NOT_PERSONAL].filter((param) => isHidden(param) || !freeText.has(param))
        ).toEqual([]);
    });
});
