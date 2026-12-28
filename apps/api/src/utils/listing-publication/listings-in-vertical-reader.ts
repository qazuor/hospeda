/**
 * The listing reader of the agreement consistency check (HOS-3601, HOS-3602): one query per
 * vertical for every listing an add-on targets.
 */

import { listingContractModel } from '@repo/db';
import type { AgreementListingReader } from '@repo/service-core';

/**
 * Production {@link AgreementListingReader}. The model is resolved on every call, so importing
 * this module never touches `@repo/db`.
 *
 * @param input - The vertical and the candidate listing ids
 * @returns The ids that are listings of that vertical
 */
export const readListingsInVertical: AgreementListingReader = (input) =>
    listingContractModel.findListingIdsInVertical(input);
