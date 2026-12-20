/**
 * @file group-birthday-i18n.test.ts
 * @description i18n of groups and the birthday benefit (HOS-2277/2278): `venue.group.*`,
 * `venue.birthday.*`, `account.groups.*`, the new `account.venueReservations` keys, the
 * billing row and the stable API reasons exist in es, en and pt with the same keys and
 * params, en and pt differ from es, and every literal key the new files name resolves.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VENUE_RESERVATION_REASONS } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { CLIENT_I18N_KEY_PREFIXES } from '@/lib/i18n-client-namespaces';

const ROOT = resolve(import.meta.dirname, '../../../../..');
type Json = { readonly [key: string]: string | Json };

function load({ locale, file }: { readonly locale: string; readonly file: string }): Json {
    return JSON.parse(
        readFileSync(resolve(ROOT, `packages/i18n/src/locales/${locale}/${file}.json`), 'utf8')
    ) as Json;
}

function flatten({ node, prefix }: { readonly node: Json; readonly prefix: string }) {
    return Object.entries(node).reduce<Record<string, string>>((acc, [key, value]) => {
        const path = `${prefix}.${key}`;
        if (typeof value === 'string') acc[path] = value;
        else Object.assign(acc, flatten({ node: value, prefix: path }));
        return acc;
    }, {});
}

function subtree({ locale }: { readonly locale: string }): Record<string, string> {
    const venue = load({ locale, file: 'venue' });
    const account = load({ locale, file: 'account' });
    const billing = load({ locale, file: 'billing' }) as {
        comparison: { row: Json; rowDesc: Json };
    };
    const apiError = load({ locale, file: 'common' }).apiError as Record<string, string>;
    const reasons = [
        'GROUPS_NOT_ALLOWED',
        'GROUP_FULL',
        'ALREADY_MEMBER',
        'GROUP_CLOSED',
        'BIRTHDAY_NOT_AVAILABLE',
        'BIRTHDAY_MIN_PARTY',
        'BIRTHDAY_DAY_NOT_VALID'
    ];
    return {
        ...flatten({ node: venue.group as Json, prefix: 'venue.group' }),
        ...flatten({ node: venue.birthday as Json, prefix: 'venue.birthday' }),
        ...flatten({ node: account.groups as Json, prefix: 'account.groups' }),
        ...flatten({
            node: (account.venueReservations as Record<string, Json>).group as Json,
            prefix: 'account.venueReservations.group'
        }),
        'account.venueReservations.birthdayNotice':
            (account.venueReservations as Record<string, string>).birthdayNotice ?? '',
        'billing.comparison.row.venueGroupReservations':
            (billing.comparison.row as Record<string, string>).venueGroupReservations ?? '',
        'billing.comparison.rowDesc.venueGroupReservations':
            (billing.comparison.rowDesc as Record<string, string>).venueGroupReservations ?? '',
        ...Object.fromEntries(
            reasons.map((reason) => [`common.apiError.${reason}`, apiError[reason] ?? ''])
        )
    };
}

describe('group and birthday i18n', () => {
    const es = subtree({ locale: 'es' });

    it('has a non-empty Spanish text for every key', () => {
        expect(Object.keys(es).length).toBeGreaterThan(90);
        for (const [key, value] of Object.entries(es)) expect(value, key).not.toBe('');
    });

    it('has a text for each of the seven weekdays', () => {
        for (let day = 0; day < 7; day += 1)
            expect(es[`venue.birthday.weekdays.${day}`]).toBeTruthy();
    });

    it('covers every group and birthday reason the API publishes', () => {
        for (const reason of [
            'GROUPS_NOT_ALLOWED',
            'GROUP_FULL',
            'ALREADY_MEMBER',
            'GROUP_CLOSED',
            'BIRTHDAY_NOT_AVAILABLE',
            'BIRTHDAY_MIN_PARTY',
            'BIRTHDAY_DAY_NOT_VALID'
        ]) {
            expect(Object.values(VENUE_RESERVATION_REASONS)).toContain(reason);
            expect(es[`common.apiError.${reason}`], reason).toBeTruthy();
        }
    });

    it.each([
        'en',
        'pt'
    ] as const)('%s has the same keys and params as es, and is not a copy', (locale) => {
        const other = subtree({ locale });
        expect(Object.keys(other).sort()).toEqual(Object.keys(es).sort());
        for (const [key, value] of Object.entries(es)) {
            const params = [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
            const translated = [...(other[key] ?? '').matchAll(/\{\{(\w+)\}\}/g)]
                .map((m) => m[1])
                .sort();
            expect(translated, `${locale}:${key}`).toEqual(params);
            // Genuine cognates that read the same in Portuguese.
            if (
                value.length > 12 &&
                !(locale === 'pt' && ['Confirmando...', 'Válido: {{days}}'].includes(value))
            )
                expect(other[key], `${locale}:${key}`).not.toBe(value);
        }
    });

    it('registers the new namespaces for the client bundle', () => {
        for (const prefix of ['venue.group', 'venue.birthday', 'account.groups']) {
            expect(CLIENT_I18N_KEY_PREFIXES).toContain(prefix);
        }
    });

    it('says the DNI is asked at the door, and that the benefit is claimed at the venue', () => {
        expect(es['venue.birthday.block.requiresId']).toBe(
            'Si reservás con cumpleaños te vamos a pedir el DNI en la puerta.'
        );
        expect(es['venue.birthday.block.claimAtVenue']).toContain('local');
    });
});

describe('keys named by the new files', () => {
    const es = subtree({ locale: 'es' });
    const FILES = [
        'apps/web/src/components/venue/reservations/ReservationExtrasFields.tsx',
        'apps/web/src/components/venue/reservations/ReservationSuccess.tsx',
        'apps/web/src/components/venue/reservations/VenueReservationButton.client.tsx',
        'apps/web/src/components/venue/group/GroupJoin.client.tsx',
        'apps/web/src/components/venue/VenueBirthdayBlock.astro',
        'apps/web/src/components/account/reservations/VenueBirthdayBenefitForm.client.tsx',
        'apps/web/src/components/account/reservations/VenueReservationSettingsForm.client.tsx',
        'apps/web/src/components/account/reservations/GroupOrganizerPanel.tsx',
        'apps/web/src/components/account/reservations/MyGroupMemberships.client.tsx',
        'apps/web/src/components/account/reservations/ReservationBadges.tsx',
        'apps/web/src/components/account/reservations/MyReservationsList.client.tsx',
        'apps/web/src/pages/grupo/[token].astro'
    ];

    it.each(FILES)('%s only names keys that exist', (file) => {
        const source = readFileSync(resolve(ROOT, file), 'utf8');
        const literals = [
            ...source.matchAll(
                /'((?:venue\.group|venue\.birthday|account\.groups|account\.venueReservations\.group|account\.venueReservations\.birthdayNotice)\.?[A-Za-z.]*)'/g
            )
        ].map((match) => match[1] as string);
        for (const key of literals) {
            const exists = key in es || `${key}_other` in es;
            expect(exists, key).toBe(true);
        }
    });
});
