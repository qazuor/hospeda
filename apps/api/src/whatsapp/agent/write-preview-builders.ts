/**
 * Per-tool preview builders of the WhatsApp write confirmations (HOS-2185 T-035,
 * spec 6.6, G-2, AC-8).
 *
 * The owner's confirmation is the only defense against a model that was
 * prompt-injected through third-party text, so a preview must show exactly what
 * will execute, on a target the owner can identify:
 *
 * - Third-party text inside the frame (guest and provider names, usage notes)
 *   goes through `sanitizeDisplayText`; the EXACT text an action sends goes in
 *   its own message, never inside the frame.
 * - Catalog ids are shown as names, collections as their members (capped).
 * - FAIL CLOSED: a write tool is either in {@link WRITE_PREVIEW_BUILDERS}, or in
 *   {@link REFUSED_WRITE_TOOLS}, or it is refused by `buildWritePreview`. A
 *   registry test fails when a new write tool is in none of them. A builder that
 *   cannot name its target answers a failure: no pending action, no buttons.
 *
 * @module whatsapp/agent/write-preview-builders
 */

import { ServiceErrorCode } from '@repo/schemas';
import { z } from 'zod';
import { categoryLabel } from '../../mcp/tools/listing/catalog-categories';
import type { CatalogRow } from '../../mcp/tools/listing/catalog-reader';
import {
    LISTING_TOOL_VERTICALS,
    type ListingToolVertical
} from '../../mcp/tools/listing/listing-services';
import { type ToolFailure, unexpectedToolFailure } from '../../mcp/tools/tool-errors';
import { amenityLabel, featureLabel } from '../../services/ai-context/listing-labels';
import { apiLogger } from '../../utils/logger';
import {
    buildExactTextPreviewParts,
    buildExactValuesPreviewParts,
    buildReplyInquiryPreview,
    buildWritePreviewHead,
    buildWritePreviewText,
    WHATSAPP_COPY
} from '../copy';
import {
    DISPLAY_NAME_MAX_LENGTH,
    DISPLAY_NOTE_MAX_LENGTH,
    firstNameOf,
    formatDisplayDate,
    formatDisplayDateTime,
    sanitizeDisplayText,
    summarizeList
} from './display-text';
import type {
    PreviewBuilder,
    PreviewBuilderInput,
    PreviewBuilderResult
} from './write-preview-types';
import {
    collectPreviewValues,
    type PreviewValue,
    renderPreviewValues
} from './write-preview-values';

/** Members of a collection listed in a preview before "+N más". */
const LIST_MEMBERS_SHOWN = 20;

/** Spanish labels of the fields a listing edit may carry. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
    name: 'Nombre',
    summary: 'Resumen',
    description: 'Descripción',
    phone: 'Teléfono',
    website: 'Sitio web',
    openingHours: 'Horarios',
    contactInfo: 'Contacto',
    amenityIds: 'Comodidades',
    featureIds: 'Características'
};

/** Fields that identify the target, not a value to show as a change. */
const HIDDEN_FIELDS: ReadonlySet<string> = new Set(['vertical', 'id', 'confirmationToken']);

/**
 * Write tools the WhatsApp channel refuses to preview, because their target
 * cannot be named from what the server returns (no step-1 read and no
 * single-record read exists for them). The model gets an error and nothing
 * runs. `undo_benefit_rejection` takes only a usage id: showing that id would
 * be exactly the blind confirmation this module exists to prevent.
 */
export const REFUSED_WRITE_TOOLS: ReadonlySet<string> = new Set(['undo_benefit_rejection']);

/** A failure the model reads: the preview cannot be shown, nothing was done. */
export function previewRefusedFailure(): ToolFailure {
    return {
        kind: 'denied',
        code: ServiceErrorCode.FORBIDDEN,
        message: WHATSAPP_COPY.previewRefused,
        requiresReauthentication: false,
        unexpected: false
    };
}

/** A preview that cannot name its target: logged, nothing is stored or sent. */
function cannotNameTarget(input: {
    readonly toolName: string;
    readonly reason: string;
}): PreviewBuilderResult {
    apiLogger.error(
        { tool: input.toolName, reason: input.reason },
        'WhatsApp write preview cannot name its target; refusing it'
    );
    return { ok: false, failure: unexpectedToolFailure() };
}

/** A call that names ids the catalog does not know: nothing to preview. */
function unknownCatalogItems(): PreviewBuilderResult {
    return {
        ok: false,
        failure: {
            kind: 'error',
            code: ServiceErrorCode.VALIDATION_ERROR,
            message:
                'No pude identificar alguna de las comodidades o características indicadas, así que no se hizo nada. Revisá la lista y probá de nuevo.',
            requiresReauthentication: false,
            unexpected: false
        }
    };
}

const single = (text: string): PreviewBuilderResult => ({ ok: true, parts: [text] });

function stringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function isListingVertical(value: unknown): value is ListingToolVertical {
    return LISTING_TOOL_VERTICALS.some((vertical) => vertical === value);
}

/** The listing name for a frame, sanitized; `null` when there is none. */
function frameName(name: string | null): string | null {
    const clean = sanitizeDisplayText({ text: name, maxLength: DISPLAY_NAME_MAX_LENGTH });
    return clean.length > 0 ? clean : null;
}

/**
 * A write preview whose `values` were rendered by {@link renderPreviewValues}:
 * one message when every value fits inline, otherwise the frame, each exact
 * value alone in its own message, and the closing question.
 */
function framedPreview(input: {
    readonly title: string;
    readonly listingName: string | null;
    readonly lines: readonly string[];
    readonly exactTexts: readonly string[];
}): PreviewBuilderResult {
    const { exactTexts, ...frame } = input;
    if (exactTexts.length === 0) return single(buildWritePreviewText(frame));
    return {
        ok: true,
        parts: buildExactValuesPreviewParts({
            head: buildWritePreviewHead(frame),
            exactTexts,
            question: WHATSAPP_COPY.confirmExactValuesQuestion
        })
    };
}

/** Display names of catalog ids, or `null` when one is not in the catalog. */
function nameCatalogIds(input: {
    readonly rows: readonly CatalogRow[];
    readonly kind: 'amenity' | 'feature';
    readonly ids: readonly string[];
}): string[] | null {
    const slugById = new Map(input.rows.map((row) => [row.id, row.slug]));
    const names: string[] = [];
    for (const id of input.ids) {
        const slug = slugById.get(id);
        if (slug === undefined) return null;
        names.push(
            input.kind === 'amenity'
                ? amenityLabel({ slug, locale: 'es' }).label
                : featureLabel({ slug, locale: 'es' }).label
        );
    }
    return names;
}

/** A listing the call targets must have been read: otherwise its target has no name. */
function requireListingName(input: PreviewBuilderInput): string | null {
    return frameName(input.listingName);
}

const ReplyStep1Schema = z.looseObject({
    accommodationName: z.string().nullish(),
    guestName: z.string().nullish(),
    inquiryCreatedAt: z.string().nullish()
});

/** `reply_inquiry`: frame, the exact text alone, question (see {@link buildReplyInquiryPreview}). */
const buildReplyInquiry: PreviewBuilder = async (input) => {
    const parsed = ReplyStep1Schema.safeParse(input.step1);
    const text = input.args.text;
    if (!parsed.success || typeof text !== 'string') {
        return cannotNameTarget({ toolName: input.toolName, reason: 'no step-1 inquiry data' });
    }
    const receivedAt = formatDisplayDateTime({ iso: parsed.data.inquiryCreatedAt });
    if (receivedAt === null) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'no inquiry date' });
    }
    return {
        ok: true,
        parts: buildReplyInquiryPreview({
            listingName: frameName(parsed.data.accommodationName ?? null),
            guestFirstName: firstNameOf({ text: parsed.data.guestName }),
            receivedAt,
            text
        })
    };
};

const UsageStep1Schema = z.looseObject({
    usage: z.looseObject({
        providerName: z.string().nullish(),
        servicedAt: z.string(),
        note: z.string().nullish()
    })
});

/** `confirm_benefit_usage` / `reject_benefit_usage`: provider, service date, note, rejection note. */
const buildAnswerBenefitUsage: PreviewBuilder = async (input) => {
    const parsed = UsageStep1Schema.safeParse(input.step1);
    if (!parsed.success) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'no step-1 usage data' });
    }
    const { usage } = parsed.data;
    const provider = sanitizeDisplayText({
        text: usage.providerName,
        maxLength: DISPLAY_NAME_MAX_LENGTH
    });
    if (provider.length === 0) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'provider has no name' });
    }
    const note = sanitizeDisplayText({ text: usage.note, maxLength: DISPLAY_NOTE_MAX_LENGTH });
    const lines = [
        `Proveedor: ${provider}`,
        `Fecha del servicio: ${formatDisplayDate({ date: usage.servicedAt })}`,
        ...(note.length > 0 ? [`Nota de quien lo declaró: ${note}`] : [])
    ];
    if (input.toolName === 'confirm_benefit_usage') {
        return single(
            buildWritePreviewText({
                title: input.title,
                listingName: null,
                lines: [...lines, 'Cuenta en los contadores públicos del proveedor y no se deshace']
            })
        );
    }
    const rejection = input.args.note;
    if (typeof rejection === 'string' && rejection.trim().length > 0) {
        const head = buildWritePreviewHead({ title: input.title, listingName: null, lines });
        return {
            ok: true,
            parts: buildExactTextPreviewParts({
                frameLines: [
                    head,
                    'Quien lo declaró recibe tu motivo por email. El texto exacto va en el mensaje que sigue:'
                ],
                exactText: rejection,
                question: WHATSAPP_COPY.confirmExactTextQuestion
            })
        };
    }
    return single(
        buildWritePreviewText({
            title: input.title,
            listingName: null,
            lines: [...lines, 'Sin motivo']
        })
    );
};

const CreateListingStep1Schema = z.looseObject({
    listing: z.looseObject({
        name: z.string().nullish(),
        typeLabel: z.string().min(1),
        destinationName: z.string().min(1),
        summary: z.string().nullish(),
        description: z.string().nullish(),
        priceLabel: z.string().nullish(),
        maxGuests: z.number().nullish(),
        bedrooms: z.number().nullish(),
        bathrooms: z.number().nullish(),
        beds: z.number().nullish(),
        businessLines: z.array(z.string()).nullish()
    })
});

const MapsLocationSchema = z.looseObject({
    location: z
        .looseObject({
            coordinates: z.object({ lat: z.number(), lng: z.number() }).nullish(),
            addressHint: z.string().nullish()
        })
        .nullish()
});

/** Longest address hint of a link shown in the frame. */
const MAPS_HINT_MAX_LENGTH = 100;

/**
 * The location line of a `create_listing` preview: what the link RESOLVED to
 * (step 1 parsed it with the tool's own parser, no fetch here), never the link
 * itself. No link gives no line; a link with no resolved point gives `null`, so
 * the preview is refused instead of asking for a blind confirmation.
 */
function describeMapsLocation(input: PreviewBuilderInput): string[] | null {
    if (typeof input.args.mapsUrl !== 'string') return [];
    const parsed = MapsLocationSchema.safeParse(input.step1);
    const point = parsed.success ? parsed.data.location?.coordinates : null;
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
    const hint = sanitizeDisplayText({
        text: parsed.success ? parsed.data.location?.addressHint : null,
        maxLength: MAPS_HINT_MAX_LENGTH
    });
    const coordinates = `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
    return [
        `Ubicación (según el link de Google Maps): ${hint.length > 0 ? `${hint} · ` : ''}${coordinates}`
    ];
}

/** `create_listing`: type and destination by name (from step 1), never by code or id. */
const buildCreateListing: PreviewBuilder = async (input) => {
    const parsed = CreateListingStep1Schema.safeParse(input.step1);
    if (!parsed.success) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'no step-1 listing data' });
    }
    const { listing } = parsed.data;
    const name = frameName(typeof input.args.name === 'string' ? input.args.name : null);
    if (name === null) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'listing has no name' });
    }
    const numbers: ReadonlyArray<readonly [string, number | null | undefined]> = [
        ['Huéspedes', listing.maxGuests],
        ['Dormitorios', listing.bedrooms],
        ['Baños', listing.bathrooms],
        ['Camas', listing.beds]
    ];
    const street = [input.args.street, input.args.number]
        .filter((part): part is string => typeof part === 'string' && part.length > 0)
        .join(' ');
    const freeText = renderPreviewValues({
        values: [
            ...(listing.summary ? [{ label: 'Resumen', exact: listing.summary }] : []),
            ...(listing.description ? [{ label: 'Descripción', exact: listing.description }] : [])
        ]
    });
    if (freeText === null) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'free text not renderable' });
    }
    const location = describeMapsLocation(input);
    if (location === null) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'maps link not resolved' });
    }
    const lines = [
        `Tipo: ${sanitizeDisplayText({ text: listing.typeLabel, maxLength: DISPLAY_NAME_MAX_LENGTH })}`,
        `Destino: ${sanitizeDisplayText({ text: listing.destinationName, maxLength: DISPLAY_NAME_MAX_LENGTH })}`,
        ...freeText.lines,
        ...(listing.priceLabel
            ? [
                  `Precio: ${sanitizeDisplayText({ text: listing.priceLabel, maxLength: DISPLAY_NAME_MAX_LENGTH })}`
              ]
            : []),
        ...numbers.flatMap(([label, value]) =>
            value === null || value === undefined ? [] : [`${label}: ${value}`]
        ),
        ...(listing.businessLines?.length
            ? [
                  `Rubros: ${summarizeList({ items: listing.businessLines, max: LIST_MEMBERS_SHOWN })}`
              ]
            : []),
        ...(street
            ? [
                  `Dirección: ${sanitizeDisplayText({ text: street, maxLength: DISPLAY_NAME_MAX_LENGTH })}`
              ]
            : []),
        ...location,
        'Se crea como borrador: no se publica'
    ];
    return framedPreview({
        title: input.title,
        listingName: name,
        lines,
        exactTexts: freeText.exactTexts
    });
};

/** `set_listing_publication`. */
const buildSetPublication: PreviewBuilder = async (input) => {
    const listingName = requireListingName(input);
    if (listingName === null) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'listing has no name' });
    }
    return single(
        buildWritePreviewText({
            title: input.title,
            listingName,
            lines: [
                input.args.action === 'pause'
                    ? 'Pausar la publicación: deja de verse en el sitio'
                    : 'Volver a poner la publicación en línea'
            ]
        })
    );
};

const CATALOG_KIND_LABEL = { amenity: 'comodidades', feature: 'características' } as const;

/** `update_listing_amenities`: the category, and the names added and removed. */
const buildUpdateAmenities: PreviewBuilder = async (input) => {
    const { args } = input;
    const listingName = requireListingName(input);
    const { kind, vertical, category } = args;
    if (
        listingName === null ||
        (kind !== 'amenity' && kind !== 'feature') ||
        !isListingVertical(vertical) ||
        typeof category !== 'string'
    ) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'target not identifiable' });
    }
    const add = stringArray(args.add);
    const remove = stringArray(args.remove);
    const catalog = await input.deps.readCatalog({ actor: input.actor, vertical, kind });
    if (catalog.error) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'catalog unreadable' });
    }
    const added = nameCatalogIds({ rows: catalog.rows, kind, ids: add });
    const removed = nameCatalogIds({ rows: catalog.rows, kind, ids: remove });
    if (added === null || removed === null) return unknownCatalogItems();
    if (added.length + removed.length === 0) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'nothing to change' });
    }
    return single(
        buildWritePreviewText({
            title: input.title,
            listingName,
            lines: [
                `Categoría: ${categoryLabel({ kind, category })} (${CATALOG_KIND_LABEL[kind]})`,
                ...(added.length > 0
                    ? [`Agregar: ${summarizeList({ items: added, max: LIST_MEMBERS_SHOWN })}`]
                    : []),
                ...(removed.length > 0
                    ? [`Quitar: ${summarizeList({ items: removed, max: LIST_MEMBERS_SHOWN })}`]
                    : [])
            ]
        })
    );
};

/** The values of one field of a basic edit; `null` when it cannot be shown, `'unknown-ids'` for a bad catalog id. */
async function describeBasicField(input: {
    readonly builder: PreviewBuilderInput;
    readonly key: string;
    readonly value: unknown;
}): Promise<PreviewValue[] | null | 'unknown-ids'> {
    const { builder, key, value } = input;
    const label = Object.hasOwn(FIELD_LABELS, key)
        ? (FIELD_LABELS[key] ?? key)
        : sanitizeDisplayText({ text: key, maxLength: 30 });
    if (label.length === 0) return null;
    const kind = key === 'amenityIds' ? 'amenity' : key === 'featureIds' ? 'feature' : null;
    if (kind !== null && Array.isArray(value)) {
        const { vertical } = builder.args;
        if (!isListingVertical(vertical)) return null;
        const catalog = await builder.deps.readCatalog({ actor: builder.actor, vertical, kind });
        if (catalog.error) return null;
        const names = nameCatalogIds({ rows: catalog.rows, kind, ids: stringArray(value) });
        if (names === null) return 'unknown-ids';
        const members = summarizeList({ items: names, max: LIST_MEMBERS_SHOWN });
        return [
            {
                label: `${label} (queda con ${names.length})`,
                inline: members.length > 0 ? members : 'ninguna'
            }
        ];
    }
    return collectPreviewValues({ label, value });
}

/** `update_listing_basic`: one line per field; strings and objects as exact messages, collections by members. */
const buildUpdateBasic: PreviewBuilder = async (input) => {
    const listingName = requireListingName(input);
    if (listingName === null) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'listing has no name' });
    }
    const values: PreviewValue[] = [];
    for (const [key, value] of Object.entries(input.args)) {
        if (HIDDEN_FIELDS.has(key) || value === undefined) continue;
        const described = await describeBasicField({ builder: input, key, value });
        if (described === 'unknown-ids') return unknownCatalogItems();
        if (described === null) {
            return cannotNameTarget({
                toolName: input.toolName,
                reason: 'a field is not nameable'
            });
        }
        values.push(...described);
    }
    if (values.length === 0) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'nothing to change' });
    }
    const rendered = renderPreviewValues({ values });
    if (rendered === null) {
        return cannotNameTarget({ toolName: input.toolName, reason: 'too many values' });
    }
    return framedPreview({
        title: input.title,
        listingName,
        lines: rendered.lines,
        exactTexts: rendered.exactTexts
    });
};

/**
 * The specific preview of each write tool that has one. A write tool absent
 * from here and from {@link REFUSED_WRITE_TOOLS} is refused.
 */
export const WRITE_PREVIEW_BUILDERS: Readonly<Record<string, PreviewBuilder>> = {
    reply_inquiry: buildReplyInquiry,
    confirm_benefit_usage: buildAnswerBenefitUsage,
    reject_benefit_usage: buildAnswerBenefitUsage,
    create_listing: buildCreateListing,
    set_listing_publication: buildSetPublication,
    update_listing_amenities: buildUpdateAmenities,
    update_listing_basic: buildUpdateBasic
};
