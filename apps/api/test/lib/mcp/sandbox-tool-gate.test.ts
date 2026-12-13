/**
 * HOS-2184: the sandbox (demo) account gate of MCP tool calls, over the REAL
 * registry. Deny-by-default: every write tool outside the frozen allowlist is
 * refused for a sandbox caller, reads always pass, and a regular account is
 * never gated. Iterating `MCP_TOOL_DEFINITIONS` means a write tool added
 * tomorrow is refused for a sandbox caller without editing the gate.
 */

import { ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    checkSandboxToolGate,
    SANDBOX_ALLOWED_WRITE_TOOLS
} from '../../../src/lib/mcp/sandbox-tool-gate';
import { MCP_TOOL_DEFINITIONS } from '../../../src/mcp/tools/registry';
import { TOOL_SANDBOX_ACCOUNT_MESSAGE } from '../../../src/mcp/tools/tool-errors';

const SANDBOX = { isSandboxAccount: true } as const;
const REGULAR = { isSandboxAccount: false } as const;

const EXPECTED_BLOCKED = [
    'set_listing_publication',
    'confirm_benefit_usage',
    'reject_benefit_usage',
    'undo_benefit_rejection',
    // HOS-2926 (AC-15): a public reply to a third party's review.
    'reply_review'
] as const;

const EXPECTED_ALLOWED = [
    'create_listing',
    'update_listing_basic',
    'update_listing_amenities',
    'reply_inquiry'
] as const;

const byName = (name: string) => {
    const definition = MCP_TOOL_DEFINITIONS.find((tool) => tool.name === name);
    if (!definition) throw new Error(`tool ${name} is not registered`);
    return definition;
};

describe('checkSandboxToolGate (HOS-2184)', () => {
    it('freezes the allowlist', () => {
        // Assert
        expect([...SANDBOX_ALLOWED_WRITE_TOOLS].sort()).toEqual([...EXPECTED_ALLOWED].sort());
    });

    it('the registry write tools are exactly the blocked plus the allowed ones', () => {
        // Act
        const writes = MCP_TOOL_DEFINITIONS.filter((tool) => tool.isWrite).map((tool) => tool.name);

        // Assert: a new write tool shows up here and is refused by default
        expect([...writes].sort()).toEqual([...EXPECTED_BLOCKED, ...EXPECTED_ALLOWED].sort());
    });

    it.each(
        EXPECTED_BLOCKED
    )('refuses %s for a sandbox caller with the neutral message', (name) => {
        // Act
        const failure = checkSandboxToolGate({ definition: byName(name), actor: SANDBOX });

        // Assert
        expect(failure).toMatchObject({
            code: ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY,
            message: TOOL_SANDBOX_ACCOUNT_MESSAGE,
            kind: 'denied'
        });
    });

    it.each(EXPECTED_ALLOWED)('lets %s through for a sandbox caller', (name) => {
        // Act + Assert
        expect(checkSandboxToolGate({ definition: byName(name), actor: SANDBOX })).toBeUndefined();
    });

    it('never gates a read tool', () => {
        // Arrange
        const reads = MCP_TOOL_DEFINITIONS.filter((tool) => !tool.isWrite);

        // Assert
        expect(reads.length).toBeGreaterThan(5);
        for (const definition of reads) {
            expect(
                checkSandboxToolGate({ definition, actor: SANDBOX }),
                definition.name
            ).toBeUndefined();
        }
    });

    it('refuses an unknown future write tool by default', () => {
        // Act
        const failure = checkSandboxToolGate({
            definition: { name: 'delete_everything', isWrite: true },
            actor: SANDBOX
        });

        // Assert
        expect(failure?.code).toBe(ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY);
    });

    it('never gates a regular account or an actor without the flag', () => {
        // Assert
        for (const definition of MCP_TOOL_DEFINITIONS) {
            expect(checkSandboxToolGate({ definition, actor: REGULAR })).toBeUndefined();
            expect(checkSandboxToolGate({ definition, actor: {} })).toBeUndefined();
        }
    });
});
