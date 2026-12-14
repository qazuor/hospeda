/**
 * The CRUD contract registry (HOS-2861).
 *
 * Every concrete `BaseCrudService` subclass under `src/` registers exactly one
 * entry here, through its domain file in `./entries/`. `registry-completeness.test.ts`
 * fails when a subclass is missing or an entry names a class that no longer exists,
 * and `scripts/check-getbyid-tests.sh` (SPEC-083) enforces the same in the Guards job.
 */

import type { CrudContractInput } from './crud-contract';
import { CATALOG_CRUD_ENTRIES } from './entries/catalog.entries';
import { CONTENT_CRUD_ENTRIES } from './entries/content.entries';
import { EVENTS_CRUD_ENTRIES } from './entries/events.entries';
import { HOST_TRADE_CRUD_ENTRIES } from './entries/host-trade.entries';
import { LISTINGS_CRUD_ENTRIES } from './entries/listings.entries';
import { PEOPLE_CRUD_ENTRIES } from './entries/people.entries';
import { PLACES_CRUD_ENTRIES } from './entries/places.entries';
import { PLATFORM_CRUD_ENTRIES } from './entries/platform.entries';
import { SOCIAL_CRUD_ENTRIES } from './entries/social.entries';

/** All registered entries, in domain order. */
export const CRUD_CONTRACT_REGISTRY: readonly CrudContractInput[] = [
    ...CATALOG_CRUD_ENTRIES,
    ...CONTENT_CRUD_ENTRIES,
    ...EVENTS_CRUD_ENTRIES,
    ...HOST_TRADE_CRUD_ENTRIES,
    ...LISTINGS_CRUD_ENTRIES,
    ...PEOPLE_CRUD_ENTRIES,
    ...PLACES_CRUD_ENTRIES,
    ...PLATFORM_CRUD_ENTRIES,
    ...SOCIAL_CRUD_ENTRIES
];
