/**
 * "Ir a {campo}" navigation for the form error summary.
 *
 * Clicking a summary entry must land the operator on the failing field. Two
 * things stand between the click and the caret:
 *
 * 1. The field may live inside a collapsed accordion section. The page opens
 *    it first (`openSection` event bus, `section-navigation.ts`), which
 *    mounts the panel; this module only owns the second half — after a frame,
 *    scroll the field into view and move focus to it.
 * 2. Not every field renders a natively focusable control under
 *    `field-<id>`: selectors render a button (fine), but rich-text editors
 *    and composite widgets render a plain wrapper `div`. For those the
 *    container itself is focused with a `tabindex={-1}` added on the fly, so
 *    the failure is on screen and announced instead of silently skipped.
 *
 * The `field-<id>` DOM ids are built by every field component under
 * `components/entity-form/fields/` (`const fieldId = \`field-${config.id}\``).
 *
 * @module entity-pages/utils/go-to-field
 */

/** DOM id prefix every entity-form field puts on its control or wrapper. */
export const FIELD_ELEMENT_ID_PREFIX = 'field-';

/** Elements that can take focus without help. */
const FOCUSABLE_SELECTOR =
    'input, textarea, select, button, a[href], [contenteditable], [tabindex]';

/**
 * Runs `callback` after the next layout frame (rAF), falling back to a
 * macrotask where `requestAnimationFrame` does not exist (tests, old workers).
 */
export function scheduleAfterFrame(callback: () => void): void {
    if (typeof window === 'undefined') return;
    if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => callback());
        return;
    }
    window.setTimeout(callback, 0);
}

/**
 * Scrolls the field `fieldId` into view and moves focus to it.
 *
 * Focus order: the control carrying `field-<id>` when natively focusable,
 * else its first focusable descendant, else the container itself (given a
 * `tabindex={-1}` first). Returns `false` when the field is not mounted —
 * the summary entry stays on screen either way.
 *
 * @param fieldId - Form field id, dot-notation allowed (matches the config id).
 * @returns `true` when focus landed on something.
 */
export function focusFieldElement(fieldId: string): boolean {
    if (typeof document === 'undefined') return false;
    const element = document.getElementById(`${FIELD_ELEMENT_ID_PREFIX}${fieldId}`);
    if (!element) return false;

    element.scrollIntoView({ block: 'center' });

    const target =
        (element.matches(FOCUSABLE_SELECTOR) ? element : null) ??
        element.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
        element;

    // A wrapper with no focusable descendant (editor containers) gets a
    // programmatic tabindex so it can hold focus.
    if (target === element && !element.matches(FOCUSABLE_SELECTOR)) {
        element.setAttribute('tabindex', '-1');
    }
    target.focus({ preventScroll: true });
    return true;
}
