/**
 * HOS-2926 (AC-31) — a restriction expires when its capability ships: no
 * restriction id may name a registered tool. Without this, an entry such as
 * `reply_review` would keep telling the owner "todavía no puedo" while the
 * tool that does it sits in the registry.
 *
 * Limit: it catches EXACT name matches only. A restriction whose id differs
 * from the tool that retires it (for example `read_promotions` against a future
 * `list_promotions`) passes here; that entry still has to be deleted by hand
 * when the capability ships.
 *
 * @module test/mcp/tools/restrictions/restriction-catalog-vs-tools
 */

import { describe, expect, it } from 'vitest';
import { MCP_TOOL_DEFINITIONS } from '../../../../src/mcp/tools/registry';
import {
    RESTRICTION_CATALOG,
    RESTRICTION_IDS
} from '../../../../src/mcp/tools/restrictions/restriction-catalog';

describe('restriction catalog vs registered tools', () => {
    it('names no restriction after a registered tool', () => {
        // Arrange
        const toolNames = new Set(MCP_TOOL_DEFINITIONS.map((tool) => tool.name));

        // Act
        const stale = RESTRICTION_IDS.filter((id) => toolNames.has(id));

        // Assert
        expect(stale).toEqual([]);
    });

    it('no longer carries the reply_review entry now that the tool exists', () => {
        // Assert
        expect(toolNamesInclude('reply_review')).toBe(true);
        expect(Object.keys(RESTRICTION_CATALOG)).not.toContain('reply_review');
    });
});

function toolNamesInclude(name: string): boolean {
    return MCP_TOOL_DEFINITIONS.some((tool) => tool.name === name);
}
