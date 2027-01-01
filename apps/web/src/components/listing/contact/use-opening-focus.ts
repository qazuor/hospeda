import type { RefObject } from 'react';
import { useEffect } from 'react';
import type { ListingContactPanelOpen } from '@/lib/listing-contact/listing-contact-events';

/**
 * Takes the focus to the part of the contact panel an opening asks for.
 *
 * @param input.request - The opening, or `null` while the panel is closed.
 * @param input.whatsappRef - The WhatsApp channel.
 * @param input.formRef - The inquiry form.
 */
export function useOpeningFocus({
    request,
    whatsappRef,
    formRef
}: {
    readonly request: ListingContactPanelOpen | null;
    readonly whatsappRef: RefObject<HTMLElement | null>;
    readonly formRef: RefObject<HTMLDivElement | null>;
}): void {
    useEffect(() => {
        const target =
            request?.focus === 'whatsapp'
                ? whatsappRef.current
                : request?.focus === 'form'
                  ? formRef.current
                  : null;
        if (!target) return;
        // Dialog queues its default focus in the opening frame. Let it finish first.
        let focusFrame = 0;
        const openingFrame = requestAnimationFrame(() => {
            focusFrame = requestAnimationFrame(() => {
                target.scrollIntoView?.({ block: 'nearest' });
                target.focus({ preventScroll: true });
            });
        });
        return () => {
            cancelAnimationFrame(openingFrame);
            cancelAnimationFrame(focusFrame);
        };
    }, [request, whatsappRef, formRef]);
}
