/**
 * @file tool-definition.ts
 * @description The transport-agnostic shape of a Hospeda assistant tool
 * (HOS-2184 T-012, spec §6.5 and §12).
 *
 * A tool is a plain function `({ actor, input, context }) → result` plus the
 * metadata every transport needs to expose it: name, description, Zod input
 * schema, read/write kind and the person-state operation. Nothing here imports
 * the MCP SDK: the MCP binding (`lib/mcp/bind-tool.ts`) is one thin consumer,
 * and the HOS-2185 WhatsApp agent is meant to be another, calling
 * `runTool`/`executeTool` (`run-tool.ts`) without MCP.
 */

import type { PortalDestination, PortalLocale } from '@repo/portal-routes';
import type { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { EmailUnverifiedAllowedOperation } from '@repo/verticals';
import type { z } from 'zod';

/**
 * Error code a tool may report. Every {@link ServiceErrorCode}, plus the
 * `RATE_LIMIT_EXCEEDED` literal the API's rate limiters already emit
 * (`middlewares/rate-limit.ts`), so a limiter refusal maps like any other.
 */
export type ToolErrorCode = ServiceErrorCode | 'RATE_LIMIT_EXCEEDED';

/**
 * Error payload a handler returns. Structurally a superset of the `error`
 * branch of `ServiceOutput<T>`, so a service result can be returned as is.
 */
export interface ToolErrorPayload {
    /** Machine-readable code; decides the user-facing message. */
    readonly code: ToolErrorCode;
    /** Internal message. Logged at most, never shown to the user. */
    readonly message: string;
    /** Structured details (validation field errors). */
    readonly details?: unknown;
    /** Machine-readable reason (`ServiceError.reason`). */
    readonly reason?: string;
    /**
     * A portal destination where the user can resolve the refusal. A handler
     * names a DESTINATION, never a URL: the executor builds the URL from the
     * configured site URL, so no handler can emit an arbitrary link. Wins over
     * {@link ToolDefinition.refusalAction}, and is subject to the same rules
     * (none for transient errors, none that would confirm an id).
     */
    readonly link?: ToolRefusalLink;
    /** Id of the help topic that explains this refusal (`get_help`, HOS-2333). */
    readonly helpTopicId?: string;
    /**
     * Audit classification the handler knows better than the code does: a
     * `VALIDATION_ERROR` that is really a refusal by Hospeda (an incomplete
     * listing, HOS-2375) names `denied` so the history does not read it as bad
     * data from the assistant. Applied only together with a matching
     * `reasonMessages` entry; absent keeps the code's classification.
     */
    readonly kind?: 'denied' | 'error';
}

/** A portal page a refusal points the user to. */
export interface ToolAction {
    /** Absolute, locale-prefixed URL, built from the configured site URL. */
    readonly url: string;
    /** Spanish label of the link. */
    readonly label: string;
}

/**
 * What {@link ToolDefinition.refusalAction} answers: where a refusal should
 * point. The executor turns the destination into a URL, so a tool never builds
 * one and the "no id in a not-found answer" rule is enforced in one place.
 */
export interface ToolRefusalLink {
    /** The portal page. */
    readonly destination: PortalDestination;
    /** Spanish label; defaults to the destination's own. */
    readonly label?: string;
}

/**
 * What a handler resolves to. Same discriminated shape as `ServiceOutput<T>`
 * (`data` xor `error`). A handler may also throw a `ServiceError`; the
 * executor maps both the same way.
 */
export type ToolHandlerResult<TData> =
    | { readonly data: TData; readonly error?: never }
    | { readonly data?: never; readonly error: ToolErrorPayload };

/**
 * The channel a tool call arrives through. Closed on purpose: a new channel
 * is a deliberate change. `whatsapp` is the HOS-2185 assistant, which runs the
 * same tools through `executeTool`; the AI-assistant gate stays MCP-only.
 */
export type ToolChannel = 'mcp' | 'whatsapp';

/** Per-call context handed to a handler. Transport details stay out of it. */
export interface ToolContext {
    /** The channel serving the call. */
    readonly channel: ToolChannel;
    /**
     * The OAuth client the call comes through (MCP: the connector the user
     * authorized). Optional because other channels have none; tools that bind
     * something to the client (`reply_inquiry`'s confirmation token) refuse to
     * run without it.
     */
    readonly clientId?: string;
    /**
     * The locale of the user's web pages (`users.settings.languageWeb`, `es` when
     * unset or unsupported), resolved once per call by the binding. Portal links
     * carry it as their prefix. Omitted means `es`.
     */
    readonly locale?: PortalLocale;
}

/** The single entity a call acts on, for the audit record. */
export interface ToolTarget {
    /** Entity kind, e.g. `accommodation`, `conversation`. */
    readonly type: string;
    /** Entity id. */
    readonly id: string;
}

/** Scalar facts a tool adds to its audit row (`details`). */
export type ToolAuditDetails = Readonly<Record<string, string | number | boolean>>;

/**
 * Behaviour hints for the client (MCP tool annotations). `readOnlyHint` is
 * not here: it is derived from the definition's `isWrite` so the two can
 * never disagree.
 */
export interface ToolHints {
    /** Repeating the call with the same input has no further effect. Write tools only. */
    readonly idempotentHint?: boolean;
    /** The tool reaches outside Hospeda. Defaults to `false`. */
    readonly openWorldHint?: boolean;
}

/**
 * Hints of a read tool. A read tool never destroys anything, so
 * `destructiveHint` is not declarable: the MCP annotations always publish it
 * as `false` (ChatGPT directory submission requires all three hints explicit).
 */
export interface ReadToolHints extends ToolHints {
    readonly destructiveHint?: never;
}

/**
 * Hints of a write tool. `destructiveHint` is REQUIRED so a new write tool
 * cannot ship without deciding it: `true` when the call can overwrite or
 * replace existing user data or perform an irreversible, externally visible
 * action; `false` when it is purely additive and reversible.
 */
export interface WriteToolHints extends ToolHints {
    /** Whether the call may overwrite existing data or do something irreversible. */
    readonly destructiveHint: boolean;
}

/** Read/write kind of a definition: a write tool must declare `destructiveHint`. */
export type ToolKind =
    | {
          /** `true` when the call changes data. Drives `readOnlyHint` and auditing. */
          readonly isWrite: false;
          /** Extra client hints. */
          readonly hints?: ReadToolHints;
      }
    | {
          /** `true` when the call changes data. Drives `readOnlyHint` and auditing. */
          readonly isWrite: true;
          /** Client hints; `destructiveHint` is mandatory on a write tool. */
          readonly hints: WriteToolHints;
      };

/**
 * A Hospeda assistant tool.
 *
 * Callbacks use method syntax on purpose: it keeps their parameter types
 * bivariant, so a concrete `ToolDefinition<typeof schema, Data>` can sit in a
 * `readonly ToolDefinition[]` registry without casts.
 *
 * @template TSchema - Zod object schema of the input
 * @template TData - Success payload
 */
export interface ToolDefinitionBase<TSchema extends z.ZodObject = z.ZodObject, TData = unknown> {
    /** Stable tool name (`snake_case`), e.g. `list_my_listings`. */
    readonly name: string;
    /** Short human title. */
    readonly title: string;
    /**
     * Model-facing description. Tools that return third-party text must say so
     * (append `UNTRUSTED_DATA_NOTICE` from `untrusted-data.ts`, spec §6.6).
     */
    readonly description: string;
    /** Input schema. Reuse `@repo/schemas` (`.pick()`), never a new shape. */
    readonly inputSchema: TSchema;
    /**
     * Optional repair of the raw input a MODEL produced, applied by the WhatsApp
     * agent BEFORE `inputSchema` validates it (never by the MCP binding, whose
     * contract stays strict). For tools whose schema refuses a combination of
     * fields ("send exactly one of ...") that a model fills all at once, often
     * with placeholder junk. It must be pure, never throw, and return something
     * the handler's own contract accepts (the schema still validates it after).
     */
    normalizeAgentInput?(raw: unknown): unknown;
    /**
     * Optional model-facing contract for the WhatsApp agent, used INSTEAD of
     * `inputSchema` when present (never by the MCP binding, whose schema stays
     * strict). For tools whose schema has mutually exclusive fields that a
     * non-strict model fills all at once: the agent sees one unambiguous shape
     * and `toToolInput` maps what it sent onto the real input. The result is
     * still validated by `inputSchema` before the handler runs.
     */
    readonly agentInput?: {
        /** Schema the model is shown. Should describe every accepted value. */
        readonly schema: z.ZodType<Record<string, unknown>>;
        /** Model-facing description; falls back to `description`. */
        readonly description?: string;
        /** Pure mapping from the parsed agent input to the real tool input. */
        toToolInput(parsed: Record<string, unknown>): Record<string, unknown>;
    };
    /**
     * The operation this tool performs in the email-verification allow-list
     * (`EMAIL_UNVERIFIED_ALLOWED_OPERATIONS`, `@repo/verticals`), exactly like
     * a route's `emailUnverifiedOperation`. Omit it and an unverified user is
     * refused: read tools that HTTP serves to unverified users declare
     * `READ_OWN`; ordinary writes declare nothing.
     */
    readonly emailUnverifiedOperation?: EmailUnverifiedAllowedOperation;
    /**
     * Permissions that make the tool visible (HOS-2184 T-042), any-of: the
     * actor needs at least one. Absent or empty means any authenticated
     * account. `tools/list` publishes only the tools the actor satisfies and
     * `tools/call` answers a hidden one like an unknown one.
     *
     * It mirrors the handler's own permission check and never replaces it: the
     * handler keeps refusing on its own. `test/mcp/tools/required-permissions.registry.test.ts`
     * pins it per tool and compares it with the handler source.
     */
    readonly requiredPermissions?: readonly PermissionEnum[];
    /**
     * `true` when the tool is never behind the `ai_assistant_access` plan gate
     * (HOS-2184 T-040): the tools that explain the assistant and the plan itself
     * (`get_help`, `get_my_plan`), so a refused owner can still learn why.
     * Pinned in `test/lib/mcp/bind-tool.ai-gate.test.ts`.
     */
    readonly aiAccessExempt?: true;
    /**
     * Spanish messages for specific `reason` values (e.g.
     * `MESSAGE_CONTENT_BLOCKED`), shown instead of the code's default message.
     */
    readonly reasonMessages?: Readonly<Record<string, string>>;
    /**
     * Where a refusal should point the user (HOS-2326): maps the failure's
     * code, reason and offending field to a portal page. Declared next to
     * {@link reasonMessages}. The executor calls it on every failure, including
     * a malformed call (then `input` is the RAW arguments, not validated ones, so
     * read it defensively). Return `undefined` when no page helps.
     *
     * The executor, not the tool, drops the link for transient errors
     * (`SERVICE_UNAVAILABLE`, rate limit, unexpected) and for a not-found answer
     * unless the destination names no id.
     */
    refusalAction?(args: {
        readonly error: ToolErrorPayload;
        readonly input: unknown;
    }): ToolRefusalLink | undefined;
    /** Entity the call targets, for the audit record. Read from validated input. */
    auditTarget?(args: { readonly input: z.output<TSchema> }): ToolTarget | undefined;
    /**
     * Entity a SUCCESSFUL call created, read from its result, for the audit
     * record (e.g. the listing `create_listing` just inserted, whose id the input
     * cannot carry). Wins over {@link auditTarget} on success; ignored on failure.
     * `data` is typed `unknown` on purpose: typing it `TData` would make this
     * optional callback an inference site for `TData` and break definitions that
     * spread another one; read it with a schema or a guard.
     */
    auditResultTarget?(args: {
        readonly input: z.output<TSchema>;
        readonly data: unknown;
    }): ToolTarget | undefined;
    /** Length of user content the call carries (never the content), for the audit record. */
    auditContentLength?(args: { readonly input: z.output<TSchema> }): number | undefined;
    /**
     * Extra scalar facts about the call for the audit row's `details` (e.g.
     * which step of a two-step tool this call was). Read from validated input,
     * so it also applies to calls that fail. Never put user content here.
     */
    auditDetails?(args: { readonly input: z.output<TSchema> }): ToolAuditDetails | undefined;
    /**
     * The tool itself: a thin adapter over service-core. Receives validated
     * input and the caller's actor; must not know which transport serves it.
     */
    handler(args: {
        readonly actor: Actor;
        readonly input: z.output<TSchema>;
        readonly context: ToolContext;
    }): Promise<ToolHandlerResult<TData>>;
}

/**
 * A Hospeda assistant tool: the shared {@link ToolDefinitionBase} plus the
 * read/write {@link ToolKind}, which makes `destructiveHint` mandatory on
 * write tools.
 *
 * @template TSchema - Zod object schema of the input
 * @template TData - Success payload
 */
export type ToolDefinition<
    TSchema extends z.ZodObject = z.ZodObject,
    TData = unknown
> = ToolDefinitionBase<TSchema, TData> & ToolKind;

/**
 * Identity helper that infers a definition's generics from its schema and
 * handler.
 *
 * @param definition - The tool definition
 * @returns The same definition, fully typed
 *
 * @example
 * ```typescript
 * export const listMyListingsTool = defineTool({
 *     name: 'list_my_listings',
 *     title: 'Mis publicaciones',
 *     description: 'Lists the listings the user owns.',
 *     inputSchema: z.object({}).strict(),
 *     isWrite: false,
 *     emailUnverifiedOperation: 'READ_OWN',
 *     handler: async ({ actor }) => ({ data: await listOwn({ actor }) })
 * });
 * ```
 */
export function defineTool<TSchema extends z.ZodObject, TData>(
    definition: ToolDefinition<TSchema, TData>
): ToolDefinition<TSchema, TData> {
    return definition;
}
