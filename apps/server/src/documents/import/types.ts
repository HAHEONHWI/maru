/**
 * The reader Notion and the vault implement (spec 0040 §7.2).
 * The core writes batches; a reader only describes the source.
 * Source ids must not start with `maru:`.
 * An internal link in a body is `[label](maru://source/<encoded source id>)`,
 * with the source id from `encodeURIComponent`. A heading is `#heading` before
 * the closing parenthesis. The core rewrites a target it imported to
 * `maru://document/<id>`.
 */

export type ImportKind = "notion" | "obsidian";

export type ImportRole = "page" | "collection" | "row" | "attachment" | "other";

export interface NamedCount {
  readonly name: string;
  readonly count: number;
}

/** Source or imported side of the report counts (spec 0040 §7.5). */
export interface ImportCounts {
  readonly pages: number;
  readonly collections: number;
  readonly rows: number;
  readonly properties: readonly NamedCount[];
  readonly propertyValues: readonly NamedCount[];
  readonly relationEdges: readonly NamedCount[];
  readonly attachments: number;
  readonly internalLinks: number;
}

export interface ConvertedDocument {
  readonly sourceId: string;
  readonly kind: "page" | "collection";
  /** Null places the document under the source root. */
  readonly parentSourceId: string | null;
  readonly position: string;
  readonly title: string;
  readonly body: string;
  readonly created: string;
  readonly updated: string;
  /** Plain text of the source, already stripped the way §7.5 describes. */
  readonly sourcePlain: string;
  readonly props?: Record<string, unknown>;
  readonly schema?: Record<string, unknown>;
  readonly views?: readonly unknown[];
  readonly attachments?: readonly { readonly name: string }[];
}

export interface SkippedItem {
  readonly rule: string;
  readonly count: number;
  readonly type?: string;
  readonly sourceId?: string;
  readonly title?: string;
  readonly role?: ImportRole;
}

export interface MissingItem {
  readonly sourceId: string;
  readonly reason: string;
  readonly role: ImportRole;
  readonly title?: string;
}

export interface AttachmentFailure {
  readonly page: string;
  readonly name: string;
  readonly reason: string;
}

export interface ExternalFile {
  readonly page: string;
  readonly url: string;
}

export interface DocumentImportReader {
  readonly kind: ImportKind;
  readonly label: string;
  /** §7.6 criterion 7. A real import sets this only after the owner confirms. */
  readonly ownerConfirmed: boolean;
  sourceCounts(): ImportCounts;
  skipped(): readonly SkippedItem[];
  missing(): readonly MissingItem[];
  attachmentFailures(): readonly AttachmentFailure[];
  externalFiles(): readonly ExternalFile[];
  /** Targets that are in no inventory. The pass check lists them and allows them. */
  brokenTargets(): readonly string[];
  /**
   * Converted documents for this run. Called once per run. A later call may return
   * edits made in the source since the previous run.
   */
  documents(): readonly ConvertedDocument[];
}
