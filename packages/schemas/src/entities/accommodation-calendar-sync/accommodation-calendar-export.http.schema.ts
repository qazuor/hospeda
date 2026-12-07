import { z } from 'zod';

/**
 * Response schemas for the owner iCal export routes
 * (`/api/v1/protected/accommodations/{id}/calendar-sync/export`, HOS-2588).
 *
 * The feed token is a secret: it appears ONLY in {@link CalendarExportIssueResponseSchema},
 * once, when the owner issues or regenerates it. The status response never
 * carries it, and neither does any anonymous listing payload.
 */

/** `GET .../calendar-sync/export` — whether a live feed exists, never its URL. */
export const CalendarExportStatusResponseSchema = z.object({
    /** `true` while a feed URL is live (issued and not revoked). */
    active: z.boolean(),
    /** When the first token was issued; `null` when no feed was ever issued. */
    issuedAt: z.coerce.date().nullable(),
    /** When the live token was issued or last regenerated; `null` when none. */
    rotatedAt: z.coerce.date().nullable()
});

/** TypeScript type for {@link CalendarExportStatusResponseSchema}. */
export type CalendarExportStatusResponse = z.infer<typeof CalendarExportStatusResponseSchema>;

/** `POST .../calendar-sync/export` — the full secret URL, shown once. */
export const CalendarExportIssueResponseSchema = z.object({
    /** The complete HTTPS `.ics` URL to paste into the external calendar. */
    url: z.string().url(),
    /** When the first token was issued. */
    issuedAt: z.coerce.date(),
    /** When this token was issued (a regeneration moves it forward). */
    rotatedAt: z.coerce.date()
});

/** TypeScript type for {@link CalendarExportIssueResponseSchema}. */
export type CalendarExportIssueResponse = z.infer<typeof CalendarExportIssueResponseSchema>;

/** `DELETE .../calendar-sync/export` — idempotent revoke. */
export const CalendarExportRevokeResponseSchema = z.object({
    /** `true` when a live feed was revoked by this call; `false` when there was none. */
    revoked: z.boolean()
});

/** TypeScript type for {@link CalendarExportRevokeResponseSchema}. */
export type CalendarExportRevokeResponse = z.infer<typeof CalendarExportRevokeResponseSchema>;

/**
 * Shape of the secret token in the public feed path: 32 random bytes as
 * base64url (43 characters). Checked in the handler, not by the router, so a
 * malformed token answers the same 404 as every other miss.
 */
export const CalendarExportTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
