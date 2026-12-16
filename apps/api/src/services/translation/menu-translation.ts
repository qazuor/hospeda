import { randomUUID } from 'node:crypto';
import { admitVenueMenuTranslationBatch, releaseVenueMenuTranslationBatch } from '@repo/db';
import {
    ServiceErrorCode,
    VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION,
    VenueMenuItemInputSchema,
    VenueMenuSectionInputSchema,
    type VenueMenuTranslationRequest,
    type VenueMenuTranslationResponse,
    VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { resolveEntitlementStep } from '@repo/verticals';
import { enforceAiQuota } from '../../utils/listing-access/ai-quota-gate';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { runMeteredTranslation } from './metered-translation';

/** Translate draft text without reading or writing menu content. */
export async function proposeMenuTranslation({
    venueId,
    ownerId,
    operationId = randomUUID(),
    rows
}: {
    readonly venueId: string;
    readonly ownerId: string;
    readonly operationId?: string;
    readonly rows: VenueMenuTranslationRequest['rows'];
}): Promise<VenueMenuTranslationResponse> {
    const effectiveSetSnapshot = await getListingAccessPorts().effectiveSet({
        userId: ownerId,
        vertical: VerticalEnum.VENUE
    });
    const entitlement = await resolveEntitlementStep({
        userId: ownerId,
        vertical: VerticalEnum.VENUE,
        keys: ['ai_translate'],
        effectiveSet: async () => effectiveSetSnapshot
    });
    if (!entitlement.allowed) {
        throw new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required', {
            entitlementKey: 'ai_translate'
        });
    }
    const { outcome } = await admitVenueMenuTranslationBatch({
        ownerId,
        venueId,
        operationId,
        rows: rows.length,
        checkQuota: (quotaContext) =>
            enforceAiQuota({
                userId: ownerId,
                vertical: VerticalEnum.VENUE,
                feature: 'translate',
                limitKey: 'max_ai_translate_per_month',
                effectiveSetSnapshot,
                quotaContext
            })
    });
    if (outcome === 'expired') {
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Menu translation operation expired'
        );
    }
    if (outcome === 'row-limit') {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Menu translation operation row limit exceeded',
            {
                maxRows: VENUE_MENU_TRANSLATION_MAX_ROWS_PER_OPERATION
            }
        );
    }
    const fields = Object.fromEntries(
        rows.flatMap(({ name, description }, index) => [
            [`menu.name.${index}`, name],
            [`menu.description.${index}`, description ?? '']
        ])
    );
    const result = await runMeteredTranslation({
        trigger: 'button',
        entityType: 'venue',
        entityId: venueId,
        billedUserId: ownerId,
        vertical: VerticalEnum.VENUE,
        fields,
        proposalOnly: true,
        quotaReserved: true
    });
    if (result.outcome === 'unavailable') {
        // Nothing was spent: the unit reserved for this batch is not counted.
        await releaseVenueMenuTranslationBatch({
            ownerId,
            venueId,
            operationId,
            rows: rows.length
        });
        throw new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            'AI translation is unavailable',
            undefined,
            'AI_TRANSLATION_UNAVAILABLE'
        );
    }
    if (result.outcome !== 'proposed') throw providerFailure();

    const translations = new Map(
        result.translations
            .filter((entry) => entry.success && entry.translatedText.trim())
            .map((entry) => [`${entry.fieldType}:${entry.locale}`, entry.translatedText.trim()])
    );
    const proposed = rows.map(({ kind, name, description }, index) => {
        const schema = kind === 'section' ? VenueMenuSectionInputSchema : VenueMenuItemInputSchema;
        const pair = (field: 'name' | 'description', es: string | null | undefined) => {
            const en = translations.get(`menu.${field}.${index}:en`);
            const pt = translations.get(`menu.${field}.${index}:pt`);
            return es && en && pt ? { es, en, pt } : null;
        };
        const nameI18n = schema.shape.nameI18n.safeParse(pair('name', name));
        const descriptionI18n = schema.shape.descriptionI18n.safeParse(
            pair('description', description)
        );
        return {
            nameI18n: nameI18n.success ? (nameI18n.data ?? null) : null,
            descriptionI18n: descriptionI18n.success ? (descriptionI18n.data ?? null) : null
        };
    });
    if (!proposed.some((row) => row.nameI18n || row.descriptionI18n)) throw providerFailure();
    return { rows: proposed };
}

function providerFailure(): ServiceError {
    return new ServiceError(
        ServiceErrorCode.PROVIDER_ERROR,
        'No complete menu translation was returned'
    );
}
