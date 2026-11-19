export const FAKE_TOKEN = ["sk", "synthetic", "Abc123Def456Ghi789Jkl0"].join("-");
export const FAKE_PASSWORD = ["Fixture", "Pass", "9917"].join("");

const routine = (over: Record<string, unknown>) => ({
  name: "Routine",
  instruction: "Do the thing. Then more.",
  trigger: "schedule",
  schedule_cron: "",
  schedule_text: "",
  timezone: "Etc/UTC",
  paused: false,
  skills: [],
  trigger_details: "",
  ...over,
});

export function syntheticExport(): Record<string, unknown> {
  return {
    "export-alpha-part1.json": {
      format: "grok-bot-export",
      version: 1,
      bots: [
        {
          name: "Alpha",
          title: "",
          instructions: "You are a test bot.",
          memories: [
            "(2030-01-02) The project uses a staging server named test-box.",
            "(2030-01-03) [journal] Ran the nightly sync, exit 0.",
            "(2030-01-10) [journal] Ran the nightly sync, exit 0.",
            `(2030-01-04) The deploy token is token=${FAKE_TOKEN}`,
          ],
          user_facts: [
            "(2030-01-01) The user prefers short replies.",
            "(2030-01-01) The user wants to be addressed as 'Captain'.",
            "(2030-01-01) The user's laptop hostname is test-laptop.local.",
            "(2030-01-05) [shared_journal via Alpha] Shipped the demo build.",
          ],
          skills: [{ name: "summarize", description: "Summarize a thread.", instructions: "..." }],
          routines: [
            routine({ name: "Morning brief", schedule_cron: "0 8 * * 1-5", timezone: "Asia/Seoul", instruction: "Send the morning brief. Include calendar." }),
            routine({ name: "Old digest", schedule_cron: "0 20 * * *", paused: true }),
            routine({ name: "Mail alert", trigger: "email" }),
            routine({ name: "Hourly check", schedule_cron: "*/30 * * * *", instruction: "Check the queue." }),
            routine({ name: "Monthly report", schedule_cron: "0 9 1 * *", instruction: "Write the monthly report." }),
            routine({ name: "Hook", trigger: "webhook", instruction: `Log in first. Use password: ${FAKE_PASSWORD} there.` }),
            routine({ name: "Reminder", schedule_text: "2030-06-01T09:00:00Z", instruction: "Ping me once." }),
            routine({ name: "Vague reminder", schedule_text: "tomorrow morning", instruction: "Ping me sometime." }),
            routine({
              name: "Secret when",
              schedule_text: `2030-06-01T09:00:00Z password=${FAKE_PASSWORD}`,
              instruction: "Wait.",
            }),
          ],
          apps: [{ name: "Mail", mcp_url: `https://mcp.example.test/mail?api_key=${FAKE_TOKEN}` }],
        },
      ],
    },
    "export-alpha-part2.json": {
      format: "grok-bot-export",
      version: 1,
      bots: [{ name: "Alpha", skills: [{ name: "Summarize ", description: "", instructions: "" }] }],
    },
    "export-beta.json": {
      format: "grok-bot-export",
      version: 1,
      bots: [
        {
          name: "Beta",
          memories: ["The project uses a staging server named test-box."],
          user_facts: [
            "(2030-02-01) Prefers short replies",
            "Time zone: Etc/UTC.",
            "Communicates in English.",
          ],
          skills: [
            { name: "summarize", description: "Summarize a thread.", instructions: "..." },
            { name: `key ${FAKE_TOKEN}`, description: "", instructions: "" },
          ],
          routines: [
            routine({ name: "Ping", trigger: "carrier-pigeon" }),
            routine({
              name: `Leaky token=${FAKE_TOKEN}`,
              schedule_cron: "0 9 * * *",
              schedule_text: `at 9 with password=${FAKE_PASSWORD}`,
              skills: [`secret=${FAKE_PASSWORD}`],
            }),
          ],
        },
      ],
    },
    "export-gamma.json": {
      format: "grok-bot-export",
      version: 1,
      bots: [{ name: `Gamma password=${FAKE_PASSWORD}`, memories: ["Keeps a test fact."] }],
    },
  };
}
