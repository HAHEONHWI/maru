/**
 * Stdio MCP proxy. The Claude adapter spawns this process. It forwards
 * newline JSON-RPC to the server's private socket and does not run tools.
 */
import { createInterface } from "node:readline";
import { createConnection } from "node:net";

const socketPath = process.env.MARU_MCP_SOCKET;
if (socketPath === undefined || socketPath.length === 0) {
  process.stderr.write("MARU_MCP_SOCKET is missing\n");
  process.exit(1);
}

const socket = createConnection(socketPath);
let open = false;
const waiting: string[] = [];

socket.on("connect", () => {
  open = true;
  for (const line of waiting) writeSocket(line);
  waiting.length = 0;
});
socket.on("error", () => {
  process.exit(1);
});
socket.on("close", () => {
  process.exit(0);
});

const inbound = createInterface({ input: process.stdin });
inbound.on("line", (line) => {
  if (line.trim() === "") return;
  if (!open) waiting.push(line);
  else writeSocket(line);
});
process.stdin.on("close", () => {
  socket.end();
});

const outbound = createInterface({ input: socket });
outbound.on("line", (line) => {
  if (line.trim() === "") return;
  process.stdout.write(`${line}\n`);
});

function writeSocket(line: string): void {
  socket.write(`${line}\n`);
}
