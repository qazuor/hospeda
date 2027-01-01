/**
 * @file use-unit-connections.ts
 * @description The calendars of every unit of a complex or hotel, in a single request (HOS-55).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { webLogger } from '@/lib/logger';
import type { UnitConnections } from '../units/unit-calendar-links';

/** What {@link useUnitConnections} returns. */
export interface UseUnitConnectionsResult {
    /** The connections by unit, the last time they were read. `null` until then. */
    readonly connections: ReadonlyMap<string, UnitConnections> | null;
    /** The last read failed: what is on screen may be old. */
    readonly hasError: boolean;
    readonly reload: () => Promise<void>;
}

/**
 * Reads the calendars of the units.
 *
 * @param input.accommodationId - The complex or hotel
 */
export function useUnitConnections({
    accommodationId
}: {
    readonly accommodationId: string;
}): UseUnitConnectionsResult {
    const [connections, setConnections] = useState<UseUnitConnectionsResult['connections']>(null);
    const [hasError, setHasError] = useState(false);
    /** An old answer never replaces a newer one. */
    const readRef = useRef(0);

    const reload = useCallback(async () => {
        readRef.current += 1;
        const read = readRef.current;
        const result = await unitsApi.listCalendars({ accommodationId });
        if (read !== readRef.current) return;
        setHasError(!result.ok);
        if (result.ok) {
            setConnections(
                new Map(result.data.units.map((unit) => [unit.unitId, unit.connections]))
            );
        } else {
            webLogger.warn('[UnitConnectionsSummary] status failed:', result.error);
        }
    }, [accommodationId]);

    useEffect(() => {
        void reload();
    }, [reload]);

    return { connections, hasError, reload };
}
