export const EXCHANGE_CAP = 5;

export const EXCHANGE_CAP_REASON =
  "Not answered: this exchange reached 5 messages";

type PrintedMessage = {
  readonly message: string;
  readonly turn: string | null;
  readonly reason?: string;
};

export function formatBotMessageResult(result: PrintedMessage): string {
  if (result.turn === null) return `${result.reason ?? EXCHANGE_CAP_REASON}\n`;
  return `${result.message} ${result.turn}\n`;
}
