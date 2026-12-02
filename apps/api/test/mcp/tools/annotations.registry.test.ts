/**
 * Guard (HOS-2184, ChatGPT directory submission): every registered MCP tool
 * publishes explicit `readOnlyHint`, `destructiveHint` and `openWorldHint`
 * booleans in its `tools/list` annotations. OpenAI rejects a submission when
 * any tool omits one of them.
 */
import { describe, expect, it } from 'vitest';
import { buildToolListEntry } from '../../../src/lib/mcp/bind-tool';
import { MCP_TOOL_DEFINITIONS } from '../../../src/mcp/tools/registry';

describe('MCP tool annotations (registry guard)', () => {
    it('has at least one registered tool', () => {
        expect(MCP_TOOL_DEFINITIONS.length).toBeGreaterThan(0);
    });

    it.each(
        MCP_TOOL_DEFINITIONS.map((definition) => [definition.name, definition] as const)
    )('%s publishes boolean readOnlyHint, destructiveHint and openWorldHint', (_name, definition) => {
        // Arrange / Act
        const { annotations } = buildToolListEntry({ definition });

        // Assert
        expect(typeof annotations?.readOnlyHint).toBe('boolean');
        expect(typeof annotations?.destructiveHint).toBe('boolean');
        expect(typeof annotations?.openWorldHint).toBe('boolean');
        expect(annotations?.readOnlyHint).toBe(!definition.isWrite);
    });

    it.each(
        MCP_TOOL_DEFINITIONS.filter((definition) => !definition.isWrite).map(
            (definition) => [definition.name, definition] as const
        )
    )('read tool %s is never destructive', (_name, definition) => {
        // Arrange / Act
        const { annotations } = buildToolListEntry({ definition });

        // Assert
        expect(annotations?.destructiveHint).toBe(false);
    });

    it.each(
        MCP_TOOL_DEFINITIONS.filter((definition) => definition.isWrite).map(
            (definition) => [definition.name, definition] as const
        )
    )('write tool %s declares destructiveHint itself', (_name, definition) => {
        // Arrange / Act / Assert
        expect(typeof definition.hints?.destructiveHint).toBe('boolean');
    });
});
