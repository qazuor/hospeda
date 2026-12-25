/**
 * @file client-capabilities.ts
 * @description One log line per MCP client initialization, saying which client
 * connected and which capabilities it declares (HOS-2247: which clients
 * support elicitation).
 *
 * The endpoint is stateless and serves two protocol eras, so this reads the
 * HTTP messages instead of the SDK's `Server` accessors:
 *
 * - 2025-era clients send `initialize` once; the negotiated protocol version is
 *   the one in the response.
 * - 2026-07-28 clients have no handshake; they send `server/discover`, with
 *   their identity and capabilities in `params._meta`.
 *
 * Privacy: the record holds client name and version, protocol version and
 * capability KEYS. Nothing about the user, the token or the request. Every
 * value is client-declared, so it is validated and length-capped, and a value
 * that fails is dropped. Nothing here can throw into the request.
 */

import {
    CLIENT_CAPABILITIES_META_KEY,
    CLIENT_INFO_META_KEY,
    PROTOCOL_VERSION_META_KEY
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import { apiLogger } from '../../utils/logger';

/** Label of the log line. Filter `hops logs api` on it. */
export const MCP_CLIENT_LOG_MESSAGE = 'mcp-client-initialized';

// The caps keep the whole line under the logger's 1000-char truncation.
const MAX_TEXT_LENGTH = 100;
const MAX_KEY_LENGTH = 40;
const MAX_CAPABILITY_KEYS = 10;
const MAX_ELICITATION_MODES = 4;

/** Printable text only: a control character could forge a second log line. */
const TextSchema = z
    .string()
    .min(1)
    .max(MAX_TEXT_LENGTH)
    .regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);

const KeySchema = z
    .string()
    .max(MAX_KEY_LENGTH)
    .regex(/^[A-Za-z0-9._/-]+$/);

const ObjectSchema = z.record(z.string(), z.unknown());

/** The only fields that are ever logged. */
export interface McpClientRecord {
    readonly clientName: string | null;
    readonly clientVersion: string | null;
    readonly protocolVersion: string | null;
    readonly capabilityKeys: readonly string[];
    readonly elicitation: boolean;
    /** Sub-keys of `elicitation` (`form`, `url`). Empty for `elicitation: {}`. */
    readonly elicitationModes: readonly string[];
    readonly sampling: boolean;
    readonly roots: boolean;
}

const asObject = (value: unknown): Record<string, unknown> | null => {
    const parsed = ObjectSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
};

const asText = (value: unknown): string | null => {
    const parsed = TextSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
};

const safeKeys = ({ value, max }: { readonly value: unknown; readonly max: number }): string[] =>
    Object.keys(asObject(value) ?? {})
        .filter((key) => KeySchema.safeParse(key).success)
        .slice(0, max);

/**
 * Builds the record from a parsed JSON-RPC request.
 *
 * @param input - The request body, as received
 * @returns The record, or `null` when the body is not an initialization or
 *   carries no capabilities object. For `initialize`, `protocolVersion` is
 *   `null`: only the response knows the negotiated one.
 *
 * @example
 * ```ts
 * extractMcpClientRecord({ body: await request.json() });
 * ```
 */
export function extractMcpClientRecord({
    body
}: {
    readonly body: unknown;
}): McpClientRecord | null {
    const message = asObject(body);
    const method = message?.method;
    if (method !== 'initialize' && method !== 'server/discover') {
        return null;
    }
    const params = asObject(message?.params);
    const isHandshake = method === 'initialize';
    const meta = asObject(params?._meta);
    const capabilities = asObject(
        isHandshake ? params?.capabilities : meta?.[CLIENT_CAPABILITIES_META_KEY]
    );
    if (!capabilities) {
        return null;
    }
    const info = asObject(isHandshake ? params?.clientInfo : meta?.[CLIENT_INFO_META_KEY]);
    return {
        clientName: asText(info?.name),
        clientVersion: asText(info?.version),
        protocolVersion: isHandshake ? null : asText(meta?.[PROTOCOL_VERSION_META_KEY]),
        capabilityKeys: safeKeys({ value: capabilities, max: MAX_CAPABILITY_KEYS }),
        elicitation: asObject(capabilities.elicitation) !== null,
        elicitationModes: safeKeys({
            value: capabilities.elicitation,
            max: MAX_ELICITATION_MODES
        }),
        sampling: asObject(capabilities.sampling) !== null,
        roots: asObject(capabilities.roots) !== null
    };
}

/** The `result` of a JSON-RPC response sent as JSON or as an SSE event. */
function readResult(text: string): Record<string, unknown> | null {
    const payloads = text.startsWith('{')
        ? [text]
        : text
              .split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice('data:'.length));
    for (const payload of payloads) {
        try {
            const result = asObject(asObject(JSON.parse(payload))?.result);
            if (result) return result;
        } catch {
            // Not a JSON payload (SSE keep-alive): try the next one.
        }
    }
    return null;
}

/** Logs the record once the response proves the initialization succeeded. */
async function writeLog({
    record,
    response
}: {
    readonly record: McpClientRecord;
    readonly response: Response;
}): Promise<void> {
    try {
        const result = readResult(await response.text());
        if (!result) return;
        const entry: McpClientRecord = {
            ...record,
            protocolVersion: record.protocolVersion ?? asText(result.protocolVersion)
        };
        apiLogger.info(`${MCP_CLIENT_LOG_MESSAGE} ${JSON.stringify(entry)}`);
    } catch {
        // Measurement only: a failure here must never affect the client.
    }
}

/** Arguments for {@link withMcpClientLog}. RO-RO. */
export interface WithMcpClientLogArgs {
    /** The incoming request. Read through a clone, so `handle` gets it intact. */
    readonly request: Request;
    /** Serves the request. */
    readonly handle: () => Promise<Response>;
}

/**
 * Serves an MCP request and, when it is a successful client initialization,
 * logs the client's declared capabilities. The response is returned as soon as
 * `handle` produces it; logging does not delay it.
 *
 * @param args - Request and the function that serves it
 * @returns The response of `handle`, unchanged
 *
 * @example
 * ```ts
 * return withMcpClientLog({ request, handle: () => mcpHandler.fetch(request) });
 * ```
 */
export async function withMcpClientLog({
    request,
    handle
}: WithMcpClientLogArgs): Promise<Response> {
    let record: McpClientRecord | null = null;
    if (request.method === 'POST') {
        try {
            record = extractMcpClientRecord({ body: await request.clone().json() });
        } catch {
            // Not JSON: the SDK answers the client.
        }
    }
    const response = await handle();
    if (record && response.ok) {
        void writeLog({ record, response: response.clone() });
    }
    return response;
}
