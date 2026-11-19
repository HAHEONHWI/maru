export interface CompactRequest {
  readonly conversationId: string;
  readonly turnId: string;
  readonly account: string;
  readonly model: string;
}

export function compactTurn(_request: CompactRequest): Promise<boolean> {
  return Promise.resolve(false);
}
