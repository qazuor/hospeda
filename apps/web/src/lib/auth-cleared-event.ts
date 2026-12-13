/**
 * Name of the window event `clearCachedAuthMe` fires on every auth-state
 * transition (HOS-2709). Kept in its own module so a listener (an island that
 * holds per-viewer data, like the listing WhatsApp number) can subscribe without
 * importing the whole auth cache.
 */
export const AUTH_CLEARED_EVENT = 'hospeda:auth-cleared' as const;
