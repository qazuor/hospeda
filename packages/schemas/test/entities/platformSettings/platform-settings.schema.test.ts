/**
 * Unit tests for platform-settings Zod schemas (SPEC-156).
 *
 * Coverage:
 *   - Key enum: accepts the 3 supported keys, rejects others.
 *   - SeoDefaultsValueSchema: valid/invalid shapes + URL rule.
 *   - MaintenanceModeValueSchema: required `enabled`, optional `message`.
 *   - AnnouncementItemSchema: UUID id, tri-locale text, variant enum,
 *     optional ISO-8601 date window.
 *   - AnnouncementsValueSchema: array passthrough.
 *   - PlatformSettingsResponseSchema (discriminated union): branch routing per
 *     `key`, and that a value mismatched to its key is rejected.
 *
 * @module test/entities/platformSettings/platform-settings.schema.test
 */

import { describe, expect, it } from 'vitest';
import {
    COMMERCIAL_PROPOSAL_DEFAULTS,
    CommercialProposalDefaultsSchema,
    resolveProposalConditions
} from '../../../src/entities/commercial-proposal/commercial-proposal.defaults';
import {
    AGREEMENT_DEFAULTS,
    AgreementDefaultsValueSchema,
    ManualPaymentInstructionsValueSchema
} from '../../../src/entities/platformSettings/agreement-settings.schema';

import {
    AddonPurchasesFreezeValueSchema,
    AnnouncementItemSchema,
    AnnouncementsValueSchema,
    DEFAULT_TRACKING_MODE,
    MaintenanceModeValueSchema,
    PaidSignupsFreezeValueSchema,
    PlatformSettingsKeySchema,
    PlatformSettingsResponseSchema,
    ProviderWatchAuthorizationInputSchema,
    ProviderWatchAuthorizationValueSchema,
    PublicSessionRecordingResponseSchema,
    PublicTrackingModeResponseSchema,
    SeoDefaultsValueSchema,
    SessionRecordingPatchSchema,
    SessionRecordingPurgeRequestSchema,
    SessionRecordingPurgeResponseSchema,
    SessionRecordingRetentionDaysSchema,
    SessionRecordingValueSchema,
    TrackingModeSchema,
    TrackingModeValueSchema
} from '../../../src/entities/platformSettings/platform-settings.schema';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';
const VALID_ACTOR_UUID = '22222222-2222-4222-8222-222222222222';
const VALID_TIMESTAMP = '2026-05-28T12:34:56.000Z';

describe('PlatformSettingsKeySchema', () => {
    it('accepts each of the 9 supported keys', () => {
        for (const key of [
            'seo.defaults',
            'maintenance.mode',
            'announcements.global',
            'billing.paidSignupsFreeze',
            'billing.addonPurchasesFreeze',
            'billing.providerWatchAuthorization',
            'analytics.sessionRecording',
            'analytics.trackingMode',
            'analytics.publicStats'
        ]) {
            expect(PlatformSettingsKeySchema.safeParse(key).success).toBe(true);
        }
    });

    it('rejects unknown keys', () => {
        const result = PlatformSettingsKeySchema.safeParse('seo.unknown');
        expect(result.success).toBe(false);
    });
});

describe('HOS-2347 SessionRecordingValueSchema', () => {
    it('accepts a boolean enabled value', () => {
        expect(SessionRecordingValueSchema.safeParse({ enabled: true }).success).toBe(true);
        expect(SessionRecordingValueSchema.safeParse({ enabled: false }).success).toBe(true);
    });

    it('AC-A6: rejects a non-boolean enabled value', () => {
        // Arrange
        const value = { enabled: 'yes' };

        // Act
        const result = SessionRecordingValueSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(false);
    });

    it('routes the analytics.sessionRecording branch of the response union', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'analytics.sessionRecording',
            value: { enabled: true },
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        });
        expect(result.success).toBe(true);
    });
});

describe('HOS-2347 retention period', () => {
    it.each([14, 30, 60])('accepts %i days', (days) => {
        expect(SessionRecordingRetentionDaysSchema.safeParse(days).success).toBe(true);
    });

    it.each([0, 7, 15, 90, -30, 30.5, '30', null])('rejects %s', (days) => {
        expect(SessionRecordingRetentionDaysSchema.safeParse(days).success).toBe(false);
    });

    it('defaults to 30 when a stored row predates the field', () => {
        // Arrange
        const legacyRow = { enabled: true };

        // Act
        const result = SessionRecordingValueSchema.parse(legacyRow);

        // Assert
        expect(result).toEqual({ enabled: true, retentionDays: 30 });
    });

    it('keeps an explicit period and rejects a value outside the enum', () => {
        expect(SessionRecordingValueSchema.parse({ enabled: false, retentionDays: 14 })).toEqual({
            enabled: false,
            retentionDays: 14
        });
        expect(
            SessionRecordingValueSchema.safeParse({ enabled: true, retentionDays: 45 }).success
        ).toBe(false);
    });

    it('the purge response carries the counts, the period used and stoppedEarly', () => {
        const valid = {
            replaysDeleted: 3,
            heatmapEventsDeleted: 0,
            savedReplaysDeleted: 1,
            retentionDays: 30,
            stoppedEarly: false
        };
        expect(SessionRecordingPurgeResponseSchema.safeParse(valid).success).toBe(true);
        expect(
            SessionRecordingPurgeResponseSchema.safeParse({ ...valid, replaysDeleted: -1 }).success
        ).toBe(false);
        expect(
            SessionRecordingPurgeResponseSchema.safeParse({ ...valid, stoppedEarly: undefined })
                .success
        ).toBe(false);
    });

    it('the purge request is strictly { retentionDays: 14 | 30 | 60 }', () => {
        expect(SessionRecordingPurgeRequestSchema.safeParse({ retentionDays: 14 }).success).toBe(
            true
        );
        expect(SessionRecordingPurgeRequestSchema.safeParse({ retentionDays: 45 }).success).toBe(
            false
        );
        expect(SessionRecordingPurgeRequestSchema.safeParse({}).success).toBe(false);
        expect(
            SessionRecordingPurgeRequestSchema.safeParse({ retentionDays: 30, x: 1 }).success
        ).toBe(false);
    });

    it('the patch accepts either field alone, and refuses none or a bad period', () => {
        expect(SessionRecordingPatchSchema.safeParse({ enabled: true }).success).toBe(true);
        expect(SessionRecordingPatchSchema.safeParse({ retentionDays: 60 }).success).toBe(true);
        expect(SessionRecordingPatchSchema.safeParse({}).success).toBe(false);
        expect(SessionRecordingPatchSchema.safeParse({ retentionDays: 7 }).success).toBe(false);
    });
});

describe('HOS-2347 PublicSessionRecordingResponseSchema', () => {
    it('accepts exactly { enabled }', () => {
        expect(PublicSessionRecordingResponseSchema.safeParse({ enabled: false }).success).toBe(
            true
        );
    });

    it('AC-P2: rejects any extra key (no updatedAt/updatedBy leak)', () => {
        const result = PublicSessionRecordingResponseSchema.safeParse({
            enabled: true,
            updatedBy: VALID_ACTOR_UUID
        });
        expect(result.success).toBe(false);
    });
});

describe('HOS-1749 AddonPurchasesFreezeValueSchema', () => {
    it('accepts a boolean frozen value', () => {
        expect(AddonPurchasesFreezeValueSchema.safeParse({ frozen: true }).success).toBe(true);
    });
});

describe('HOS-1749 PaidSignupsFreezeValueSchema', () => {
    it('accepts a boolean frozen value', () => {
        // Arrange
        const value = { frozen: true };

        // Act
        const result = PaidSignupsFreezeValueSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(true);
    });

    it('accepts an explicitly open setting', () => {
        // Arrange
        const value = { frozen: false };

        // Act
        const result = PaidSignupsFreezeValueSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects a missing frozen field', () => {
        // Arrange
        const value = {};

        // Act
        const result = PaidSignupsFreezeValueSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(false);
    });

    it("rejects 'yes' instead of coercing it to a boolean", () => {
        // Arrange
        const value = { frozen: 'yes' };

        // Act
        const result = PaidSignupsFreezeValueSchema.safeParse(value);

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('SeoDefaultsValueSchema', () => {
    const validSeo = {
        metaTitleTemplate: '%s | Hospeda',
        metaDescriptionDefault: 'Alojamientos en Concepción del Uruguay',
        ogImageDefault: 'https://hospeda.com.ar/og.png'
    };

    it('accepts a valid SEO defaults value', () => {
        expect(SeoDefaultsValueSchema.safeParse(validSeo).success).toBe(true);
    });

    it('rejects empty metaTitleTemplate', () => {
        const result = SeoDefaultsValueSchema.safeParse({ ...validSeo, metaTitleTemplate: '' });
        expect(result.success).toBe(false);
    });

    it('rejects non-URL ogImageDefault', () => {
        const result = SeoDefaultsValueSchema.safeParse({
            ...validSeo,
            ogImageDefault: 'not-a-url'
        });
        expect(result.success).toBe(false);
    });

    describe('indexNowEnabled (HOS-585 / AC-13)', () => {
        /**
         * The load-bearing one. Every `seo.defaults` row written before this
         * field existed lacks it, and the admin page calls `safeParse` on the
         * stored value before rendering. A required boolean would fail all of
         * them and take the page down. Asserting the resulting VALUE — not just
         * `.success` — is what makes this test able to fail: a schema that
         * dropped the field entirely would still parse, but would not produce
         * `false`.
         */
        it('parses a row stored before the field existed, defaulting to false', () => {
            const result = SeoDefaultsValueSchema.safeParse(validSeo);

            expect(result.success).toBe(true);
            expect(result.success && result.data.indexNowEnabled).toBe(false);
        });

        it('preserves an explicit true', () => {
            const result = SeoDefaultsValueSchema.safeParse({
                ...validSeo,
                indexNowEnabled: true
            });

            expect(result.success && result.data.indexNowEnabled).toBe(true);
        });

        it('preserves an explicit false', () => {
            const result = SeoDefaultsValueSchema.safeParse({
                ...validSeo,
                indexNowEnabled: false
            });

            expect(result.success && result.data.indexNowEnabled).toBe(false);
        });

        it('rejects a non-boolean', () => {
            const result = SeoDefaultsValueSchema.safeParse({
                ...validSeo,
                indexNowEnabled: 'true'
            });

            expect(result.success).toBe(false);
        });
    });
});

describe('MaintenanceModeValueSchema', () => {
    it('accepts enabled-only (message omitted)', () => {
        expect(MaintenanceModeValueSchema.safeParse({ enabled: true }).success).toBe(true);
    });

    it('accepts enabled + optional message', () => {
        const result = MaintenanceModeValueSchema.safeParse({
            enabled: false,
            message: 'Volvemos en 1 hora'
        });
        expect(result.success).toBe(true);
    });

    it('rejects missing enabled flag', () => {
        const result = MaintenanceModeValueSchema.safeParse({ message: 'no enabled' });
        expect(result.success).toBe(false);
    });
});

describe('AnnouncementItemSchema', () => {
    const validAnnouncement = {
        id: VALID_UUID,
        text: {
            es: 'Hola',
            en: 'Hello',
            pt: 'Olá'
        },
        variant: 'info' as const,
        dismissible: true
    };

    it('accepts a minimal valid announcement (no date window)', () => {
        expect(AnnouncementItemSchema.safeParse(validAnnouncement).success).toBe(true);
    });

    it('accepts an announcement with start + end dates', () => {
        const result = AnnouncementItemSchema.safeParse({
            ...validAnnouncement,
            startsAt: VALID_TIMESTAMP,
            endsAt: '2026-06-01T00:00:00.000Z'
        });
        expect(result.success).toBe(true);
    });

    it('rejects a non-UUID id', () => {
        const result = AnnouncementItemSchema.safeParse({ ...validAnnouncement, id: 'not-uuid' });
        expect(result.success).toBe(false);
    });

    it('rejects missing locale text (e.g., no pt)', () => {
        const result = AnnouncementItemSchema.safeParse({
            ...validAnnouncement,
            text: { es: 'Hola', en: 'Hello' }
        });
        expect(result.success).toBe(false);
    });

    it('rejects an unknown variant', () => {
        const result = AnnouncementItemSchema.safeParse({
            ...validAnnouncement,
            variant: 'success'
        });
        expect(result.success).toBe(false);
    });

    it('rejects a non-ISO-8601 startsAt', () => {
        const result = AnnouncementItemSchema.safeParse({
            ...validAnnouncement,
            startsAt: '2026/05/28'
        });
        expect(result.success).toBe(false);
    });
});

describe('AnnouncementsValueSchema', () => {
    it('accepts an empty array', () => {
        expect(AnnouncementsValueSchema.safeParse([]).success).toBe(true);
    });

    it('accepts an array of valid items', () => {
        const result = AnnouncementsValueSchema.safeParse([
            {
                id: VALID_UUID,
                text: { es: 'a', en: 'a', pt: 'a' },
                variant: 'warning',
                dismissible: false
            }
        ]);
        expect(result.success).toBe(true);
    });

    it('rejects an array containing an invalid item', () => {
        const result = AnnouncementsValueSchema.safeParse([
            {
                id: 'bad-id',
                text: { es: '', en: 'a', pt: 'a' },
                variant: 'info',
                dismissible: true
            }
        ]);
        expect(result.success).toBe(false);
    });
});

describe('PlatformSettingsResponseSchema (discriminated union)', () => {
    const baseEnvelope = {
        updatedAt: VALID_TIMESTAMP,
        updatedBy: VALID_ACTOR_UUID
    };

    it('routes seo.defaults to the SEO branch', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'seo.defaults',
            value: {
                metaTitleTemplate: '%s | Hospeda',
                metaDescriptionDefault: 'desc',
                ogImageDefault: 'https://hospeda.com.ar/og.png'
            },
            ...baseEnvelope
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.key).toBe('seo.defaults');
        }
    });

    it('routes maintenance.mode to the maintenance branch', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'maintenance.mode',
            value: { enabled: true },
            ...baseEnvelope
        });
        expect(result.success).toBe(true);
        if (result.success && result.data.key === 'maintenance.mode') {
            expect(result.data.value.enabled).toBe(true);
        }
    });

    it('routes announcements.global to the announcements branch', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'announcements.global',
            value: [
                {
                    id: VALID_UUID,
                    text: { es: 'a', en: 'a', pt: 'a' },
                    variant: 'info',
                    dismissible: true
                }
            ],
            ...baseEnvelope
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.key).toBe('announcements.global');
            expect(Array.isArray(result.data.value)).toBe(true);
        }
    });

    it('routes billing.paidSignupsFreeze to the freeze branch', () => {
        // Arrange
        const value = { frozen: true };

        // Act
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'billing.paidSignupsFreeze',
            value,
            ...baseEnvelope
        });

        // Assert
        expect(result.success).toBe(true);
        if (result.success && result.data.key === 'billing.paidSignupsFreeze') {
            expect(result.data.value.frozen).toBe(true);
        }
    });

    it('rejects a maintenance value under billing.paidSignupsFreeze', () => {
        // Arrange
        const value = { enabled: true };

        // Act
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'billing.paidSignupsFreeze',
            value,
            ...baseEnvelope
        });

        // Assert
        expect(result.success).toBe(false);
    });

    it('rejects a key/value mismatch (seo.defaults shape under maintenance.mode key)', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'maintenance.mode',
            value: {
                metaTitleTemplate: '%s | Hospeda',
                metaDescriptionDefault: 'desc',
                ogImageDefault: 'https://hospeda.com.ar/og.png'
            },
            ...baseEnvelope
        });
        expect(result.success).toBe(false);
    });

    it('rejects an unknown key (discriminator failure)', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'unknown.key',
            value: { whatever: true },
            ...baseEnvelope
        });
        expect(result.success).toBe(false);
    });
});

describe('HOS-1512 ProviderWatchAuthorizationValueSchema', () => {
    it('accepts a month and an integer maximum charge in minor units', () => {
        const result = ProviderWatchAuthorizationValueSchema.safeParse({
            month: '2026-11',
            maxChargeMinor: 150000
        });
        expect(result.success).toBe(true);
    });

    it.each([
        '2026-13',
        '2026-00',
        '2026-1',
        '26-11',
        '2026/11',
        '2026-11-01',
        ''
    ])('rejects the month %j', (month) => {
        expect(
            ProviderWatchAuthorizationValueSchema.safeParse({ month, maxChargeMinor: 100 }).success
        ).toBe(false);
    });

    it('accepts a maximum charge of 0: the authorization of a read-only battery', () => {
        expect(
            ProviderWatchAuthorizationValueSchema.safeParse({ month: '2026-11', maxChargeMinor: 0 })
                .success
        ).toBe(true);
    });

    it.each([-1, 1.5, Number.NaN, '100'])('rejects the maximum charge %j', (maxChargeMinor) => {
        expect(
            ProviderWatchAuthorizationValueSchema.safeParse({ month: '2026-11', maxChargeMinor })
                .success
        ).toBe(false);
    });

    it('is a member of the discriminated response union', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'billing.providerWatchAuthorization',
            value: { month: '2026-11', maxChargeMinor: 150000 },
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        });
        expect(result.success).toBe(true);
    });

    it('rejects the value of another key under this key', () => {
        const result = PlatformSettingsResponseSchema.safeParse({
            key: 'billing.providerWatchAuthorization',
            value: { frozen: true },
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        });
        expect(result.success).toBe(false);
    });
});

describe('HOS-1512 provider watch authorization input and consumption', () => {
    const input = { month: '2026-11', maxChargeMinor: 150000, accountId: '100000001' };

    it('accepts the input with a numeric account id and an optional nickname', () => {
        expect(ProviderWatchAuthorizationInputSchema.safeParse(input).success).toBe(true);
        expect(
            ProviderWatchAuthorizationInputSchema.safeParse({
                ...input,
                accountNickname: 'HOSPEDA'
            }).success
        ).toBe(true);
    });

    it.each([
        '',
        'abc',
        '12 34',
        '-5',
        '1'.repeat(21)
    ])('rejects the account id %j', (accountId) => {
        expect(
            ProviderWatchAuthorizationInputSchema.safeParse({ ...input, accountId }).success
        ).toBe(false);
    });

    it('requires the account id in the input', () => {
        const { accountId: _omitted, ...withoutId } = input;
        expect(ProviderWatchAuthorizationInputSchema.safeParse(withoutId).success).toBe(false);
    });

    it('strips the consumption fields from the input: a new authorization is never consumed', () => {
        const parsed = ProviderWatchAuthorizationInputSchema.parse({
            ...input,
            consumedAt: '2026-11-01T00:00:00.000Z',
            consumedByRunId: VALID_UUID
        });
        expect(parsed).not.toHaveProperty('consumedAt');
        expect(parsed).not.toHaveProperty('consumedByRunId');
    });

    it('lets the stored value carry the consumption and tolerates a missing account id', () => {
        expect(
            ProviderWatchAuthorizationValueSchema.safeParse({
                ...input,
                consumedAt: '2026-11-01T00:00:00.000Z',
                consumedByRunId: VALID_UUID
            }).success
        ).toBe(true);
        expect(
            ProviderWatchAuthorizationValueSchema.safeParse({ month: '2026-11', maxChargeMinor: 1 })
                .success
        ).toBe(true);
    });
});

describe('HOS-3216 tracking mode', () => {
    it('defaults to consent and accepts only consent and all', () => {
        expect(DEFAULT_TRACKING_MODE).toBe('consent');
        expect(TrackingModeSchema.safeParse('consent').success).toBe(true);
        expect(TrackingModeSchema.safeParse('all').success).toBe(true);
        expect(TrackingModeSchema.safeParse('none').success).toBe(false);
    });

    it('validates the stored value', () => {
        expect(TrackingModeValueSchema.safeParse({ mode: 'all' }).success).toBe(true);
        expect(TrackingModeValueSchema.safeParse({}).success).toBe(false);
        expect(TrackingModeValueSchema.safeParse({ mode: 'ALL' }).success).toBe(false);
    });

    it('keeps the public response strict: updatedAt and updatedBy are rejected', () => {
        expect(PublicTrackingModeResponseSchema.safeParse({ mode: 'consent' }).success).toBe(true);
        expect(
            PublicTrackingModeResponseSchema.safeParse({
                mode: 'consent',
                updatedAt: VALID_TIMESTAMP
            }).success
        ).toBe(false);
        expect(PublicTrackingModeResponseSchema.safeParse({ mode: 'x' }).success).toBe(false);
    });

    it('routes the analytics.trackingMode branch of the response union', () => {
        const valid = PlatformSettingsResponseSchema.safeParse({
            key: 'analytics.trackingMode',
            value: { mode: 'all' },
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        });
        const mismatched = PlatformSettingsResponseSchema.safeParse({
            key: 'analytics.trackingMode',
            value: { enabled: true },
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        });
        expect(valid.success).toBe(true);
        expect(mismatched.success).toBe(false);
    });

    it('routes the analytics.publicStats branch of the response union', () => {
        const valid = PlatformSettingsResponseSchema.safeParse({
            key: 'analytics.publicStats',
            value: {
                metrics: { visitors: { visible: true, minimum: 0 } },
                hideBelowMinimum: false,
                roundValues: true
            },
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        });
        const mismatched = PlatformSettingsResponseSchema.safeParse({
            key: 'analytics.publicStats',
            value: { mode: 'all' },
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        });
        expect(valid.success).toBe(true);
        expect(mismatched.success).toBe(false);
    });
});

describe('CommercialProposalDefaultsSchema (HOS-3271)', () => {
    const value = (
        overrides: { validityDays?: number; es?: string; en?: string; pt?: string } = {}
    ) => ({
        validityDays: overrides.validityDays ?? 15,
        conditions: {
            es: overrides.es ?? 'Condiciones',
            en: overrides.en ?? 'Conditions',
            pt: overrides.pt ?? 'Condições'
        }
    });
    const accepts = (input: unknown) => CommercialProposalDefaultsSchema.safeParse(input).success;

    it('accepts 1 and 365 days and refuses 0, 366 and a fraction', () => {
        expect(accepts(value({ validityDays: 1 }))).toBe(true);
        expect(accepts(value({ validityDays: 365 }))).toBe(true);
        expect(accepts(value({ validityDays: 0 }))).toBe(false);
        expect(accepts(value({ validityDays: 366 }))).toBe(false);
        expect(accepts(value({ validityDays: 1.5 }))).toBe(false);
    });

    it('requires Spanish and lets English and Portuguese be empty', () => {
        expect(accepts(value({ es: '' }))).toBe(false);
        expect(accepts(value({ es: '   ' }))).toBe(false);
        expect(accepts(value({ en: '', pt: '' }))).toBe(true);
    });

    it.each(['es', 'en', 'pt'])('refuses an emoji in %s', (locale) => {
        expect(accepts(value({ [locale]: 'Gracias \u{1F600}' }))).toBe(false);
    });

    it.each(['es', 'en', 'pt'])('accepts 5000 characters and refuses 5001 in %s', (locale) => {
        expect(accepts(value({ [locale]: 'a'.repeat(5000) }))).toBe(true);
        expect(accepts(value({ [locale]: 'a'.repeat(5001) }))).toBe(false);
    });

    it('keeps line breaks', () => {
        const parsed = CommercialProposalDefaultsSchema.parse(value({ es: 'Uno\nDos' }));

        expect(parsed.conditions.es).toBe('Uno\nDos');
    });

    it('seeds a value that passes its own schema', () => {
        expect(CommercialProposalDefaultsSchema.parse(COMMERCIAL_PROPOSAL_DEFAULTS)).toEqual(
            COMMERCIAL_PROPOSAL_DEFAULTS
        );
    });

    it('seeds 15 days and the texts the owner gave, word for word', () => {
        expect(COMMERCIAL_PROPOSAL_DEFAULTS).toEqual({
            validityDays: 15,
            conditions: {
                es: 'Esta propuesta es válida hasta la fecha indicada. Los precios están expresados en pesos argentinos. Incluye únicamente lo detallado en este documento. El servicio se activa una vez registrado el primer pago y se renueva en cada período hasta que alguna de las partes lo cancele. Los cambios sobre lo acordado se realizan mediante una nueva propuesta. El precio se mantiene fijo durante los primeros 6 meses. Después puede revisarse cada 6 meses, con un aviso previo de al menos 30 días. Si el cliente no está de acuerdo con el nuevo valor, puede cancelar sin costo antes de que entre en vigencia. En los planes anuales, el precio no cambia durante el año ya pagado.',
                en: "This proposal is valid until the date shown. Prices are stated in Argentine pesos. It includes only what is detailed in this document. The service is activated once the first payment is recorded and renews each period until either party cancels it. Changes to what was agreed are made through a new proposal. The price stays fixed for the first 6 months. After that, it may be reviewed every 6 months, with at least 30 days' prior notice. If the customer does not agree with the new price, they may cancel at no cost before it takes effect. On annual plans, the price does not change during the year already paid.",
                pt: 'Esta proposta é válida até a data indicada. Os preços estão expressos em pesos argentinos. Inclui somente o que está detalhado neste documento. O serviço é ativado após o registro do primeiro pagamento e é renovado a cada período até que uma das partes o cancele. As alterações no que foi acordado são feitas por meio de uma nova proposta. O preço permanece fixo durante os primeiros 6 meses. Depois disso, pode ser revisado a cada 6 meses, com aviso prévio de pelo menos 30 dias. Se o cliente não concordar com o novo valor, pode cancelar sem custo antes que ele entre em vigor. Nos planos anuais, o preço não muda durante o ano já pago.'
            }
        });
    });

    it('is part of the key enum and of the response union', () => {
        expect(PlatformSettingsKeySchema.safeParse('commercial.proposalDefaults').success).toBe(
            true
        );
        const response = {
            key: 'commercial.proposalDefaults',
            value: value(),
            updatedAt: '2026-12-26T12:00:00Z',
            updatedBy: '11111111-1111-4111-8111-111111111111'
        };
        expect(PlatformSettingsResponseSchema.safeParse(response).success).toBe(true);
    });
});

describe('resolveProposalConditions (HOS-3271)', () => {
    const conditions = { es: 'Español', en: 'English', pt: '' };

    it('returns the text of the language asked for', () => {
        expect(resolveProposalConditions({ conditions, locale: 'en' })).toBe('English');
        expect(resolveProposalConditions({ conditions, locale: 'es' })).toBe('Español');
    });

    it('uses Spanish when the language is empty', () => {
        expect(resolveProposalConditions({ conditions, locale: 'pt' })).toBe('Español');
    });
});

describe('agreement settings values (HOS-2211)', () => {
    const base = {
        defaultGraceDays: 10,
        maxChargeMinor: 200_000_000,
        linkExpiryDays: 14,
        applyingStaleHours: 24
    };

    it('pins the defaults of an absent billing.agreementDefaults row', () => {
        expect(AGREEMENT_DEFAULTS).toEqual(base);
        expect(AgreementDefaultsValueSchema.parse(AGREEMENT_DEFAULTS)).toEqual(base);
    });

    it.each([
        ['defaultGraceDays', 0],
        ['defaultGraceDays', 400],
        ['maxChargeMinor', 1_500],
        ['maxChargeMinor', 200_000_000],
        ['linkExpiryDays', 1],
        ['linkExpiryDays', 60],
        ['applyingStaleHours', 1],
        ['applyingStaleHours', 168]
    ])('accepts %s = %d', (field, value) => {
        expect(AgreementDefaultsValueSchema.safeParse({ ...base, [field]: value }).success).toBe(
            true
        );
    });

    it.each([
        ['defaultGraceDays', -1],
        ['defaultGraceDays', 1.5],
        ['maxChargeMinor', 1_499],
        ['maxChargeMinor', 200_000_001],
        ['maxChargeMinor', 2_000.5],
        ['linkExpiryDays', 0],
        ['linkExpiryDays', 61],
        ['applyingStaleHours', 0],
        ['applyingStaleHours', 169]
    ])('rejects %s = %d', (field, value) => {
        const parsed = AgreementDefaultsValueSchema.safeParse({ ...base, [field]: value });

        expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([[field]]);
    });

    it.each(Object.keys(base))('rejects a value without %s', (field) => {
        const partial = Object.fromEntries(Object.entries(base).filter(([key]) => key !== field));

        expect(AgreementDefaultsValueSchema.safeParse(partial).success).toBe(false);
    });

    it('rejects an unknown field in either value', () => {
        expect(AgreementDefaultsValueSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
        expect(
            ManualPaymentInstructionsValueSchema.safeParse({ text: 'x', extra: 1 }).success
        ).toBe(false);
    });

    it('accepts an empty and a 2000 character instruction text and rejects 2001', () => {
        const parse = (text: string) =>
            ManualPaymentInstructionsValueSchema.safeParse({ text }).success;

        expect(parse('')).toBe(true);
        expect(parse('a'.repeat(2000))).toBe(true);
        expect(parse('a'.repeat(2001))).toBe(false);
    });

    it('routes both keys through the response union with their own value shape', () => {
        const meta = {
            updatedAt: VALID_TIMESTAMP,
            updatedBy: VALID_ACTOR_UUID
        };
        const parse = (key: string, value: unknown) =>
            PlatformSettingsResponseSchema.safeParse({ key, value, ...meta }).success;

        expect(parse('billing.agreementDefaults', base)).toBe(true);
        expect(parse('billing.manualPaymentInstructions', { text: 'CBU' })).toBe(true);
        expect(parse('billing.agreementDefaults', { text: 'CBU' })).toBe(false);
        expect(parse('billing.manualPaymentInstructions', base)).toBe(false);
    });
});
