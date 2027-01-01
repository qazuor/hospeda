/**
 * @file pending-unit-inquiry.ts
 * @description Keeps the inquiry of a complex or hotel while a visitor signs in to see its WhatsApp
 * (HOS-55), on top of the page's pending action: this tab only, for a few minutes, read once. What
 * the visitor wrote never leaves the browser.
 */

import { z } from 'zod';
import { ContactOriginSchema } from '@/lib/listing-contact/listing-contact-events';
import { savePendingAction, takePendingAction } from '@/lib/pending-action';

const dateSchema = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/);

const inquirySchema = z.object({
    origin: ContactOriginSchema,
    values: z.object({
        checkIn: dateSchema,
        checkOut: dateSchema,
        guests: z.string().max(20)
    }),
    /** Which of them the visitor typed, instead of bringing them from the page. */
    typed: z.object({
        checkIn: z.boolean(),
        checkOut: z.boolean(),
        guests: z.boolean(),
        units: z.boolean()
    }),
    items: z.array(z.object({ groupId: z.string().min(1), count: z.number().int().positive() })),
    /** The visitor's own text and what was chosen when they wrote it. */
    written: z.object({ message: z.string(), selection: z.string() }).optional()
});

/** An inquiry to a complex or hotel, as the contact panel had it. */
export type PendingUnitInquiry = Readonly<z.infer<typeof inquirySchema>>;

/**
 * Keeps an inquiry until the visitor is back. An untouched one is not worth opening the panel for.
 *
 * @param input.listingId - The listing it is for.
 * @param input.inquiry - What the panel shows.
 */
export function savePendingUnitInquiry({
    listingId,
    inquiry
}: {
    readonly listingId: string;
    readonly inquiry: PendingUnitInquiry;
}): void {
    const { items, values, written } = inquiry;
    if (items.length === 0 && !written && !Object.values(values).some(Boolean)) return;
    savePendingAction({
        action: { kind: 'unit-inquiry', listingId, inquiry },
        path: window.location.pathname
    });
}

/**
 * Takes the inquiry kept for a listing, and forgets it.
 *
 * @param input.listingId - The listing of the page.
 * @returns The inquiry, or `undefined` when there is none, it expired or its shape is wrong.
 */
export function takePendingUnitInquiry({
    listingId
}: {
    readonly listingId: string;
}): PendingUnitInquiry | undefined {
    const action = takePendingAction({
        path: window.location.pathname,
        matches: (candidate) =>
            candidate.kind === 'unit-inquiry' && candidate.listingId === listingId
    });
    if (action?.kind !== 'unit-inquiry') return undefined;
    return inquirySchema.safeParse(action.inquiry).data;
}
