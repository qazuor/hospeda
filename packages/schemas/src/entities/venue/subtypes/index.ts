/**
 * venue Subtypes — specialized schemas for venue-specific sub-entities.
 */

// Daily-special schemas (HOS-1041 — the menú del día, with its own validity window)
export * from './venue.daily-special.schema.js';
// Venue events schemas (HOS-1042 — the venue's own agenda, with recurrence)
export * from './venue.event.lifecycle.js';
export * from './venue.event.schema.js';
// Per-event statistics (HOS-2265 — the premium agenda comparison panel)
export * from './venue.event-stats.schema.js';

// FAQ schemas
export * from './venue.faq.schema.js';

// Media schemas (HOS-372 relational gallery, mirrors accommodation.media.schema.ts)
export * from './venue.media.schema.js';

// Menu schemas (HOS-895 — structured carta, uploaded photo/PDF, external link)
export * from './venue.menu.schema.js';
export * from './venue.menu-translation.schema.js';

// Policies (HOS-2060 — the venue extension of the shared listing policies)
export * from './venue.policies.schema.js';

// Review schemas (uses venueRatingSchema for the rating breakdown)
export * from './venue.review.schema.js';
