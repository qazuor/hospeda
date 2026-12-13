/**
 * The location lines of a `create_listing` preview (HOS-2185 T-035, security
 * review): the point the Google Maps link RESOLVED to, never the link itself.
 *
 * @module whatsapp/agent/write-preview-location
 */

import { z } from 'zod';
import type { PreviewBuilderInput } from './write-preview-types';

const MapsLocationSchema = z.looseObject({
    location: z
        .looseObject({
            coordinates: z.object({ lat: z.number(), lng: z.number() }).nullish()
        })
        .nullish()
});

/**
 * The location lines of a `create_listing` preview: the point step 1 resolved
 * (the tool's own parser, no fetch here) and a check link built here from those
 * numbers. Neither the pasted link nor its address hint is shown: the hint is
 * attacker-controllable and could present another place's name.
 *
 * @param input - The builder input (`args.mapsUrl` and the step-1 answer).
 * @returns No lines when no link was given, the lines for a resolved point, `null`
 *   when a link did not resolve (the preview is refused, not confirmed blindly).
 */
export function describeMapsLocation(input: PreviewBuilderInput): string[] | null {
    if (typeof input.args.mapsUrl !== 'string') return [];
    const parsed = MapsLocationSchema.safeParse(input.step1);
    const point = parsed.success ? parsed.data.location?.coordinates : null;
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
    const { lat, lng } = point;
    return [
        `Ubicación (según el link de Google Maps): ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        `Para verla en el mapa: https://www.google.com/maps?q=${lat},${lng}`
    ];
}
