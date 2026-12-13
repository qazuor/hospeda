/**
 * Shared types of the write-preview builders (HOS-2185 T-035, spec 6.6).
 *
 * @module whatsapp/agent/write-preview-types
 */

import type { Actor } from '@repo/service-core';
import type { CatalogKind } from '../../mcp/tools/listing/catalog-categories';
import type { CatalogReadResult } from '../../mcp/tools/listing/catalog-reader';
import type { ListingToolVertical } from '../../mcp/tools/listing/listing-services';
import type { ToolContext } from '../../mcp/tools/tool-definition';
import type { ToolFailure } from '../../mcp/tools/tool-errors';

/** Result of reading a listing's name. */
export type ListingNameResult =
    | { readonly ok: true; readonly name: string }
    | { readonly ok: false; readonly failure: ToolFailure };

/** Ports of the preview builders, all optional (the defaults read through the real tools). */
export interface WritePreviewDeps {
    /** Reads the name of a listing the actor owns (a foreign or missing one fails as not found). */
    readonly readListingName?: (input: {
        readonly actor: Actor;
        readonly context: ToolContext;
        readonly vertical: string;
        readonly id: string;
    }) => Promise<ListingNameResult>;
    /** Reads the amenity or feature catalog of one vertical (public data). */
    readonly readCatalog?: (input: {
        readonly actor: Actor;
        readonly vertical: ListingToolVertical;
        readonly kind: CatalogKind;
    }) => Promise<CatalogReadResult>;
}

/** {@link WritePreviewDeps} with every port filled in. */
export type ResolvedWritePreviewDeps = Required<WritePreviewDeps>;

/** What a preview builder receives. */
export interface PreviewBuilderInput {
    /** The tool's title (Spanish). */
    readonly title: string;
    /** The tool's name. */
    readonly toolName: string;
    /** The linked owner. */
    readonly actor: Actor;
    /** The validated input, WITHOUT any model-supplied token. */
    readonly args: Readonly<Record<string, unknown>>;
    /** The step-1 answer of a two-step tool, `null` for the others. */
    readonly step1: Readonly<Record<string, unknown>> | null;
    /** Name of the listing the call targets (read through `get_listing`), `null` when it has none. */
    readonly listingName: string | null;
    /** The turn's text came from a voice-note transcript (HOS-2923 spec 8.7). */
    readonly fromVoiceNote: boolean;
    /** Ports. */
    readonly deps: ResolvedWritePreviewDeps;
}

/** What a preview builder answers. */
export type PreviewBuilderResult =
    | {
          readonly ok: true;
          /** The messages of the preview, in the order they are sent; the last one goes with the buttons. */
          readonly parts: readonly string[];
      }
    | { readonly ok: false; readonly failure: ToolFailure };

/** Builds the preview of one write tool. */
export type PreviewBuilder = (input: PreviewBuilderInput) => Promise<PreviewBuilderResult>;
