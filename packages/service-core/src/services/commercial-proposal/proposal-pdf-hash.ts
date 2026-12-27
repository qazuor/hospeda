/**
 * @module services/commercial-proposal/proposal-pdf-hash
 *
 * The SHA-256 of the stored proposal PDF, hex encoded (HOS-3250). Shared by
 * issuing (which writes it) and reading (which verifies it), so the two halves
 * can never drift.
 */

import { createHash } from 'node:crypto';

/**
 * Hex-encoded SHA-256 of the rendered bytes.
 *
 * @param bytes - The PDF bytes
 * @returns The hash
 */
export function sha256Hex(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}
