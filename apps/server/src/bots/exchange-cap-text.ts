/** Turns one exchange may start. A later exchange has its own count. */
export const EXCHANGE_CAP = 5;

/** Shown to the sender and written in the recipient's chat when the cap is hit. */
export const EXCHANGE_CAP_REASON =
  "Not answered: this exchange reached 5 messages";

type PrintedMessage = {
  readonly message: string;
  readonly turn: string | null;
  readonly reason?: string;
};

/** What `maru bot message` prints. A missing turn is the exchange cap. */
export function formatBotMessageResult(result: PrintedMessage): string {
  if (result.turn === null) return `${result.reason ?? EXCHANGE_CAP_REASON}\n`;
  return `${result.message} ${result.turn}\n`;
}
