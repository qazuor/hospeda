import type { EmailOutboxRow } from '@repo/db';
import { getLocalDateString } from '@repo/utils';
import { formatDate } from '../../templates/utils/index.js';
import {
    LISTING_BUSINESS_LINES_CHANGED_SUBJECT,
    LISTING_CONTENT_EDITED_BY_SUPPORT_SUBJECT,
    LISTING_FIX_REPORTED_SUBJECT,
    LISTING_RETURNED_TO_COPY,
    ListingBusinessLinesChanged,
    ListingContentEditedBySupport,
    ListingFixReported,
    ListingFixRequested,
    ListingModerated,
    ListingModerationLevelChanged,
    ListingModerationLifted,
    ListingPurged,
    ListingRestitution,
    type ListingReturnedTo,
    PriceAlertClosed
} from '../../templates/verticals/index.js';
import {
    isListingNoticeVertical,
    type ListingNoticeVertical,
    resolveAccountListingsUrl,
    SUBSCRIPTION_PATH
} from './account-listing-paths.js';
import type { OutboxMailRenderer } from './email-outbox-delivery.service.js';

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
// These literals mirror SupportEditPartSchema in @repo/schemas, which notifications does not depend on.
const SUPPORT_EDIT_PART_LABELS = {
    texts: 'los textos',
    photos: 'las fotos',
    units: 'las unidades',
    commonAreas: 'los espacios comunes',
    faq: 'las preguntas frecuentes',
    hours: 'los horarios',
    other: 'otros datos'
} as const;

/**
 * Reads the names of listings of one vertical by id, whatever their state
 * (a `PURGED` listing keeps its name). A missing id means the listing could
 * not be named, and the renderer throws instead of mailing a gap (H9).
 */
export type ListingNamesReader = (input: {
    readonly vertical: ListingNoticeVertical;
    readonly ids: readonly string[];
}) => Promise<ReadonlyMap<string, string>>;

const RECURRING_ADDONS_PATH = '/es/mi-cuenta/complementos/';
const VERTICAL_LABELS: Readonly<Record<ListingNoticeVertical, string>> = {
    accommodation: 'alojamiento',
    venue: 'Comer y salir',
    experience: 'experiencia'
};

function objectPayload(row: EmailOutboxRow): Record<string, unknown> {
    const payload: unknown = row.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new TypeError('El payload del aviso de ficha no es válido');
    }
    return payload as Record<string, unknown>;
}

function readVertical(data: Record<string, unknown>): ListingNoticeVertical {
    const vertical = data.vertical;
    if (!isListingNoticeVertical(vertical)) {
        throw new TypeError('El aviso de ficha no tiene una vertical válida');
    }
    return vertical;
}

function readText(data: Record<string, unknown>, key: string): string {
    const value = data[key];
    if (typeof value !== 'string' || value.trim() === '') {
        throw new TypeError(`Falta el dato requerido «${key}» del aviso de ficha`);
    }
    return value;
}

function readIds(data: Record<string, unknown>, key: string): readonly string[] {
    const value = data[key];
    if (!Array.isArray(value) || !value.every((id) => typeof id === 'string' && id.trim() !== '')) {
        throw new TypeError(`Falta el dato requerido «${key}» del aviso de ficha`);
    }
    return value as string[];
}

function readRecurringListingAddons(
    data: Record<string, unknown>
): readonly { readonly name: string }[] | undefined {
    const value = data.recurringListingAddons;
    if (value === undefined) return undefined;
    if (
        !Array.isArray(value) ||
        !value.every(
            (item) =>
                item !== null &&
                typeof item === 'object' &&
                !Array.isArray(item) &&
                typeof item.name === 'string' &&
                item.name.trim() !== ''
        )
    ) {
        throw new TypeError('Los destaques recurrentes del aviso de ficha no son válidos');
    }
    return value as readonly { readonly name: string }[];
}

/**
 * Reads one of the four already-translated label lists of the business-lines
 * change notice. Absent is an empty list; any other shape is refused.
 */
function readLabels(data: Record<string, unknown>, key: string): readonly string[] {
    const value = data[key];
    if (value === undefined) return [];
    if (!Array.isArray(value) || !value.every((label) => typeof label === 'string')) {
        throw new TypeError(`La lista «${key}» del aviso de rubros no es válida`);
    }
    return value as string[];
}

function readReturnedTo(value: unknown): ListingReturnedTo {
    if (typeof value !== 'string' || !Object.hasOwn(LISTING_RETURNED_TO_COPY, value)) {
        throw new TypeError('El aviso de ficha no dice a dónde volvió la ficha');
    }
    return value as ListingReturnedTo;
}

function readSuggestedDate(value: unknown): string | null {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new TypeError('La fecha sugerida del pedido de arreglo no es válida');
    }
    return value;
}

function readIsoInstant(data: Record<string, unknown>, key: string, label: string): string {
    const value = data[key];
    if (
        typeof value !== 'string' ||
        !ISO_INSTANT.test(value) ||
        Number.isNaN(new Date(value).getTime())
    ) {
        throw new TypeError(`La fecha de ${label} del aviso de ficha no es válida`);
    }
    return value;
}

function readBoolean(data: Record<string, unknown>, key: string): boolean {
    const value = data[key];
    if (typeof value !== 'boolean') {
        throw new TypeError(`Falta el dato requerido «${key}» del aviso de ficha`);
    }
    return value;
}

/**
 * Renderers for the listing notices that the publication machine enqueues
 * (V/19 §4 rows 19, 24, 27, 30 and 31, plus the common PB12 confirmation).
 * The payloads carry ids, not names: names come from `readListingNames`, and
 * an id without a name throws, so the mail retries instead of going out with
 * a gap (H9 of HOS-1492).
 *
 * Also renders action 15 support content edits (V/19 §4 row 26, HOS-1675)
 * and the owner-reported fix notice to staff.
 * @param input - Site URL for links, and the listing names reader.
 * @returns The renderers keyed by outbox template.
 */
export function createVerticalListingRenderers(input: {
    readonly siteUrl: string;
    readonly readListingNames: ListingNamesReader;
}): Readonly<Record<string, OutboxMailRenderer>> {
    const site = input.siteUrl.replace(/\/$/, '');
    const accountUrl = (vertical: ListingNoticeVertical) =>
        resolveAccountListingsUrl({ siteUrl: site, vertical });
    const subscriptionUrl = `${site}${SUBSCRIPTION_PATH}`;
    const withdrawalUrl = (listingId: string) =>
        `${site}${RECURRING_ADDONS_PATH}?listing=${encodeURIComponent(listingId)}#recurring-addons`;

    async function names(
        vertical: ListingNoticeVertical,
        ids: readonly string[]
    ): Promise<readonly string[]> {
        if (ids.length === 0) return [];
        const found = await input.readListingNames({ vertical, ids });
        return ids.map((id) => {
            const name = found.get(id);
            if (typeof name !== 'string' || name.trim() === '') {
                throw new TypeError(`La ficha ${id} no tiene nombre para el aviso`);
            }
            return name;
        });
    }

    async function listingName(data: Record<string, unknown>): Promise<string> {
        const vertical = readVertical(data);
        const [name] = await names(vertical, [readText(data, 'listingId')]);
        if (name === undefined) throw new TypeError('La ficha del aviso no tiene nombre');
        return name;
    }

    return {
        'verticals.listing-business-lines-changed': async ({ row }) => {
            const data = objectPayload(row);
            const vertical = readVertical(data);
            const listingId = readText(data, 'listingId');
            const changedAt = readIsoInstant(data, 'changedAt', 'cambio de rubros');
            const addedLines = readLabels(data, 'addedLines');
            const removedLines = readLabels(data, 'removedLines');
            const shownSections = readLabels(data, 'shownSections');
            const hiddenSections = readLabels(data, 'hiddenSections');
            const carriedName =
                typeof data.listingName === 'string' && data.listingName.trim() !== ''
                    ? data.listingName
                    : null;
            const name = carriedName ?? (await listingName({ ...data, vertical, listingId }));
            const changedDate = formatDate({
                dateString: getLocalDateString({ instant: new Date(changedAt) })
            });
            return {
                subject: LISTING_BUSINESS_LINES_CHANGED_SUBJECT,
                react: (
                    <ListingBusinessLinesChanged
                        listingName={name}
                        changedDate={changedDate}
                        addedLines={addedLines}
                        removedLines={removedLines}
                        shownSections={shownSections}
                        hiddenSections={hiddenSections}
                        accountUrl={accountUrl(vertical)}
                        contactUrl={`${site}/es/contacto/`}
                    />
                )
            };
        },
        'verticals.listing-content-edited-by-support': async ({ row }) => {
            const data = objectPayload(row);
            const vertical = readVertical(data);
            const listingId = readText(data, 'listingId');
            const instant =
                typeof data.editedAt === 'string' && ISO_INSTANT.test(data.editedAt)
                    ? new Date(data.editedAt)
                    : null;
            if (!instant || Number.isNaN(instant.getTime()))
                throw new TypeError('La fecha de edición del aviso de soporte no es válida');
            if (!Array.isArray(data.parts))
                throw new TypeError('Las partes editadas del aviso de soporte no son válidas');
            const labels: string[] = [];
            for (const part of data.parts) {
                if (typeof part !== 'string' || !Object.hasOwn(SUPPORT_EDIT_PART_LABELS, part))
                    throw new TypeError(
                        'El aviso de soporte contiene una parte editada desconocida'
                    );
                labels.push(
                    SUPPORT_EDIT_PART_LABELS[part as keyof typeof SUPPORT_EDIT_PART_LABELS]
                );
            }
            const carriedName =
                typeof data.listingName === 'string' && data.listingName.trim() !== ''
                    ? data.listingName
                    : null;
            const name = carriedName ?? (await listingName({ ...data, vertical, listingId }));
            const editedDate = formatDate({ dateString: getLocalDateString({ instant }) });
            const partsText =
                labels.length === 0
                    ? null
                    : new Intl.ListFormat('es-AR', { style: 'long', type: 'conjunction' }).format(
                          labels
                      );
            return {
                subject: LISTING_CONTENT_EDITED_BY_SUPPORT_SUBJECT,
                react: (
                    <ListingContentEditedBySupport
                        listingName={name}
                        editedDate={editedDate}
                        partsText={partsText}
                        contactUrl={`${site}/es/contacto/`}
                    />
                )
            };
        },
        'verticals.price-alert-closed': async ({ row }) => {
            const data = objectPayload(row);
            readText(data, 'alertId');
            return {
                subject: 'Tu alerta de precio se cerró',
                react: <PriceAlertClosed listingName={await listingName(data)} />
            };
        },
        'verticals.listing-purged': async ({ row }) => {
            const data = objectPayload(row);
            const bySupport = readBoolean(data, 'bySupport');
            // PB12 may carry the name it read under its lock; otherwise it is read here.
            const name =
                typeof data.listingName === 'string' && data.listingName.trim() !== ''
                    ? data.listingName
                    : null;
            readVertical(data);
            readText(data, 'listingId');
            return {
                subject: 'Se borró tu ficha',
                react: (
                    <ListingPurged
                        listingName={name ?? (await listingName(data))}
                        bySupport={bySupport}
                    />
                )
            };
        },
        'verticals.listing-moderated': async ({ row }) => {
            const data = objectPayload(row);
            const reason = readText(data, 'reason');
            const listingId = readText(data, 'listingId');
            return {
                subject: 'Tu ficha está moderada',
                react: (
                    <ListingModerated
                        listingName={await listingName(data)}
                        reason={reason}
                        subscriptionUrl={subscriptionUrl}
                        recurringListingAddons={readRecurringListingAddons(data)}
                        withdrawalUrl={withdrawalUrl(listingId)}
                    />
                )
            };
        },
        'verticals.listing-fix-requested': async ({ row }) => {
            const data = objectPayload(row);
            const reason = readText(data, 'reason');
            const suggestedDate = readSuggestedDate(data.suggestedDate);
            const vertical = readVertical(data);
            return {
                subject: 'Te pedimos un arreglo en tu ficha',
                react: (
                    <ListingFixRequested
                        listingName={await listingName(data)}
                        reason={reason}
                        suggestedDate={suggestedDate}
                        accountUrl={accountUrl(vertical)}
                    />
                )
            };
        },
        'verticals.listing-fix-reported': async ({ row }) => {
            const data = objectPayload(row);
            const vertical = readVertical(data);
            const listingId = readText(data, 'listingId');
            const ownerId = readText(data, 'ownerId');
            const fixRequestId = readText(data, 'fixRequestId');
            const reason = readText(data, 'reason');
            if (!Object.hasOwn(data, 'suggestedDate')) {
                throw new TypeError('Falta el dato requerido «suggestedDate» del aviso de ficha');
            }
            const suggestedDate = readSuggestedDate(data.suggestedDate);
            const requestedAt = readIsoInstant(data, 'requestedAt', 'apertura');
            const reportedAt = readIsoInstant(data, 'reportedAt', 'aviso');
            return {
                subject: LISTING_FIX_REPORTED_SUBJECT,
                react: (
                    <ListingFixReported
                        listingName={await listingName(data)}
                        verticalLabel={VERTICAL_LABELS[vertical]}
                        listingId={listingId}
                        ownerId={ownerId}
                        fixRequestId={fixRequestId}
                        reason={reason}
                        suggestedDate={suggestedDate}
                        requestedAt={requestedAt}
                        reportedAt={reportedAt}
                    />
                )
            };
        },
        'verticals.listing-moderation-level-changed': async ({ row }) => {
            const data = objectPayload(row);
            const reason = readText(data, 'reason');
            const listingId = readText(data, 'listingId');
            const fixRequestOpen = readBoolean(data, 'fixRequestOpen');
            const returnedTo =
                data.returnedTo === undefined || data.returnedTo === null
                    ? null
                    : readReturnedTo(data.returnedTo);
            const vertical = readVertical(data);
            return {
                subject: 'Cambió la moderación de tu ficha',
                react: (
                    <ListingModerationLevelChanged
                        listingName={await listingName(data)}
                        reason={reason}
                        returnedTo={returnedTo}
                        quotaFull={data.quotaFull === true}
                        fixRequestOpen={fixRequestOpen}
                        accountUrl={accountUrl(vertical)}
                        subscriptionUrl={subscriptionUrl}
                        recurringListingAddons={readRecurringListingAddons(data)}
                        withdrawalUrl={withdrawalUrl(listingId)}
                    />
                )
            };
        },
        'verticals.listing-moderation-lifted': async ({ row }) => {
            const data = objectPayload(row);
            const returnedTo = readReturnedTo(data.returnedTo);
            const vertical = readVertical(data);
            return {
                subject: 'Se levantó la moderación de tu ficha',
                react: (
                    <ListingModerationLifted
                        listingName={await listingName(data)}
                        returnedTo={returnedTo}
                        quotaFull={data.quotaFull === true}
                        accountUrl={accountUrl(vertical)}
                    />
                )
            };
        },
        'verticals.listing-restitution': async ({ row }) => {
            const data = objectPayload(row);
            const vertical = readVertical(data);
            const restoredIds = readIds(data, 'restoredListingIds');
            const notRestoredIds = readIds(data, 'notRestoredListingIds');
            if (data.criterion !== 'LAST_FELL_FIRST_BACK') {
                throw new TypeError('El aviso de restitución no trae su criterio');
            }
            if (restoredIds.length === 0 && notRestoredIds.length === 0) {
                throw new TypeError('El aviso de restitución no nombra ninguna ficha');
            }
            const named = [...restoredIds, ...notRestoredIds];
            const withUnits = new Set(
                data.unitListingIds === undefined ? [] : readIds(data, 'unitListingIds')
            );
            const unitCount = named.filter((id) => withUnits.has(id)).length;
            return {
                subject: 'Tus fichas volvieron a publicarse',
                react: (
                    <ListingRestitution
                        restoredNames={await names(vertical, restoredIds)}
                        notRestoredNames={await names(vertical, notRestoredIds)}
                        accountUrl={accountUrl(vertical)}
                        kinds={
                            unitCount === 0
                                ? 'COMMON'
                                : unitCount === named.length
                                  ? 'UNITS'
                                  : 'BOTH'
                        }
                    />
                )
            };
        }
    };
}
