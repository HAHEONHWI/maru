/** The fixed text of a wake turn's hidden prompt (spec 0037). */

export const FOLLOW_UP_PROMPT =
  "This is the follow-up you scheduled earlier with maru later. It is not a message from the user. Your note: {note}\n\nIf there is something to tell the user now, say it. If not, run maru send --quiet and say nothing.";

export const CHECK_IN_PROMPT =
  "This is a scheduled check-in, not a message from the user. Look at what is open in this conversation, in your memory, and in your Workers. If something needs the user (a result, a question, a reminder that is due), say it in one short message. If nothing does, run maru send --quiet and say nothing.";

export const GREETING_PROMPT =
  "The user just created you and has not written yet. Greet them in two or three sentences, based on your instructions: who you are and what you can do. End with one question about what they need.";

export function followUpPrompt(note: string): string {
  return FOLLOW_UP_PROMPT.replace("{note}", () => note);
}
