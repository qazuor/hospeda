/**
 * Accommodations list page, built by the generic entity list system.
 */

import { createFileRoute } from '@tanstack/react-router';
import { AccommodationsRoute } from '@/features/accommodations/config/accommodations.config';

// TanStack Router requirement: bare reference prevents unused-import removal by bundler.
createFileRoute;

/** Accommodations list route. */
export const Route = AccommodationsRoute;
