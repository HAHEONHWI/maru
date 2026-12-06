import { createServer } from "node:http";

const REPLY = "Hi. The fake model answered.";

const SSE_FRAMES = [
  [
    "message_start",
    {
      type: "message_start",
      message: {
        id: "msg_bench_0001",
        type: "message",
        role: "assistant",
        model: "fake-model",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 24, output_tokens: 1 },
      },
    },
  ],
  ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
  [
    "content_block_delta",
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: REPLY } },
  ],
  ["content_block_stop", { type: "content_block_stop", index: 0 }],
  [
    "message_delta",
    { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 9 } },
  ],
  ["message_stop", { type: "message_stop" }],
];

function sseBody(deltas) {
  const frames = [];
  for (const frame of SSE_FRAMES) {
    if (frame[0] !== "content_block_delta" || deltas <= 1) {
      frames.push(frame);
      continue;
    }
    for (let index = 0; index < deltas; index += 1) {
      frames.push([
        "content_block_delta",
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: `piece ${String(index)} of the reply. ` } },
      ]);
    }
  }
  return frames.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
}

function chatBody(deltas) {
  const chunk = (delta, finish) => ({
    id: "chatcmpl-bench-0001",
    object: "chat.completion.chunk",
    model: "fake-model",
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const frames = [chunk({ role: "assistant", content: "" }, null)];
  if (deltas <= 1) frames.push(chunk({ content: REPLY }, null));
  else for (let index = 0; index < deltas; index += 1) frames.push(chunk({ content: `piece ${String(index)} of the reply. ` }, null));
  frames.push(chunk({}, "stop"));
  return `${frames.map((data) => `data: ${JSON.stringify(data)}\n\n`).join("")}data: [DONE]\n\n`;
}

export async function startFakeModel() {
  const arrivals = [];
  let deltas = 1;
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (req.method === "GET" && url.startsWith("/v1/models")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "fake-model", display_name: "Fake model" }], has_more: false }));
      return;
    }
    if (req.method === "POST" && (url.startsWith("/v1/messages") || url.startsWith("/v1/chat/completions"))) {
      const chat = url.startsWith("/v1/chat/completions");
      const chunks = [];
      req.on("data", (chunk) => {
        chunks.push(chunk);
      });
      req.on("end", () => {
        const bytes = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        arrivals.push({ at: performance.now(), bytes });
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        res.end(chat ? chatBody(deltas) : sseBody(deltas));
      });
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { type: "not_found_error", message: "the fake model has no such route" } }));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the fake model did not bind a port");
  return {
    baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
    requestCount: () => arrivals.length,
    lastArrival: () => arrivals.at(-1)?.at ?? null,
    requestsSince: (count) => arrivals.slice(count),
    setDeltas: (count) => {
      deltas = count;
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}
