import type * as DialogPrimitive from '@radix-ui/react-dialog';
import type * as React from 'react';

type DismissHandlers = Pick<
    React.ComponentProps<typeof DialogPrimitive.Content>,
    'onInteractOutside' | 'onEscapeKeyDown'
>;

/** The list sonner renders its toasts in. */
const TOASTER_SELECTOR = '[data-sonner-toaster]';

/** Cancels the dismissal when the event comes from a toast. */
function preventFromToast(event: Event): void {
    if (event.target instanceof Element && event.target.closest(TOASTER_SELECTOR)) {
        event.preventDefault();
    }
}

/**
 * Dismiss handlers for a Radix dialog content that treat the toasts as part of
 * the dialog. Toasts live outside its DOM, so Radix would take closing one as a
 * press outside and close the dialog too, losing whatever was typed in it.
 *
 * @param handlers - The handlers of the caller, which run first
 * @returns The handlers to spread on the content
 */
export function keepOpenOnToast({
    onInteractOutside,
    onEscapeKeyDown
}: DismissHandlers): Required<DismissHandlers> {
    return {
        onInteractOutside: (event) => {
            onInteractOutside?.(event);
            preventFromToast(event);
        },
        onEscapeKeyDown: (event) => {
            onEscapeKeyDown?.(event);
            preventFromToast(event);
        }
    };
}
