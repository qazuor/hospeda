/**
 * The location line of a `create_listing` preview (HOS-2185 T-035, security
 * review): what the Google Maps link RESOLVED to, never the link itself.
 *
 * @module whatsapp/agent/write-preview-location
 */

import { z } from 'zod';
import { sanitizeDisplayText } from './display-text';
import type { PreviewBuilderInput } from './write-preview-types';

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
export function describeMapsLocation(input: PreviewBuilderInput): string[] | null {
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
