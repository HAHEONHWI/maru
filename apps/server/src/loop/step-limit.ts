/**
 * What a bot is told when its turn has used every tool call it may make (STEP_LIMIT in engine.ts). The turn
 * then ends with the bot's own summary instead of an error.
 */
export const STEP_LIMIT_NOTE =
  "You have used every tool call this turn allows. Do not call a tool again. Tell the user, in their language, " +
  "what you did, what is left, and that they can say continue for you to go on.";
