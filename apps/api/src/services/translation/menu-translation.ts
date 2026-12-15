import {
    ServiceErrorCode,
    VenueMenuItemInputSchema,
    VenueMenuSectionInputSchema,
    type VenueMenuTranslationRequest,
    type VenueMenuTranslationResponse,
    VerticalEnum
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { runMeteredTranslation } from './metered-translation';

/** Translate draft text without reading or writing menu content. */
export async function proposeMenuTranslation({
    venueId,
    ownerId,
    rows
}: {
    readonly venueId: string;
    readonly ownerId: string;
    readonly rows: VenueMenuTranslationRequest['rows'];
}): Promise<VenueMenuTranslationResponse> {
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
        proposalOnly: true
    });
    if (result.outcome === 'unavailable') {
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
