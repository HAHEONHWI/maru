export const BODY_LIMIT: number;

export type MessageAttachment = {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  readonly attachmentId?: string;
};

export type ReadableMessage = {
  readonly id?: string;
  readonly threadId?: string;
  readonly subject?: string;
  readonly from?: string;
  readonly to?: string;
  readonly cc?: string;
  readonly date?: string;
  readonly body: string;
  readonly bodyOffset?: number;
  readonly bodyCut?: string;
  readonly attachments: readonly MessageAttachment[];
};

export function decodeEntities(text: string): string;

export function collapseText(text: string): string;

export function htmlToText(html: string): string;

export function base64UrlBytes(data: string): Uint8Array;

export function decodeBytes(bytes: Uint8Array, charset: string | undefined): string;

export function charsetOf(contentType: string | undefined): string | undefined;

export function cutBody(
  body: string,
  offset?: number,
  limit?: number,
): { readonly body: string; readonly bodyOffset?: number; readonly bodyCut?: string };

export function messageBodyText(payload: unknown): {
  readonly body: string;
  readonly attachments: readonly MessageAttachment[];
};

export function readableMessage(message: unknown, options?: { readonly offset?: number; readonly limit?: number }): ReadableMessage;
