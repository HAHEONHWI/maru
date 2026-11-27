export type ImportKind = "notion" | "obsidian";

export type ImportRole = "page" | "collection" | "row" | "attachment" | "other";

export interface NamedCount {
  readonly name: string;
  readonly count: number;
}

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
  readonly parentSourceId: string | null;
  readonly position: string;
  readonly title: string;
  readonly body: string;
  readonly created: string;
  readonly updated: string;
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
  readonly ownerConfirmed: boolean;
  sourceCounts(): ImportCounts;
  skipped(): readonly SkippedItem[];
  missing(): readonly MissingItem[];
  attachmentFailures(): readonly AttachmentFailure[];
  externalFiles(): readonly ExternalFile[];
  brokenTargets(): readonly string[];
  documents(): readonly ConvertedDocument[];
}
