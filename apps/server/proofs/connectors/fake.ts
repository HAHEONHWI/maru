import { startFakeAuthServer, TYPED_CLIENT_ID, TYPED_CLIENT_SECRET, type FakeAuthFaults, type FakeAuthServer, type RegistrationMode } from "./fake-auth.ts";
import { startFakeMcpServer, type FakeMcpServer } from "./fake-mcp.ts";
import type { Browsers, Target } from "./checks.ts";
import type { Browser } from "./signin.ts";

export type FakePair = {
  readonly auth: FakeAuthServer;
  readonly mcp: FakeMcpServer;
  readonly target: Target;
  close(): Promise<void>;
};

export async function startFakePair(
  options: { registration?: RegistrationMode; faults?: FakeAuthFaults; challengeWithoutMetadata?: boolean } = {},
): Promise<FakePair> {
  const auth = await startFakeAuthServer({
    ...(options.registration === undefined ? {} : { registration: options.registration }),
    ...(options.faults === undefined ? {} : { faults: options.faults }),
  });
  const mcp = await startFakeMcpServer({
    issuer: auth.issuer,
    isAccessToken: (token) => auth.isAccessToken(token),
    ...(options.challengeWithoutMetadata === undefined ? {} : { challengeWithoutMetadata: options.challengeWithoutMetadata }),
  });
  return {
    auth,
    mcp,
    target: {
      id: "fake",
      title: "Recorded fake MCP server and authorization server",
      serverUrl: mcp.url,
      typed: { clientId: TYPED_CLIENT_ID, clientSecret: TYPED_CLIENT_SECRET },
      metadataUrl: auth.metadataDocumentUrl,
      readTool: { name: "get_page", arguments: { page_id: "synthetic-page-1" } },
    },
    async close() {
      await mcp.close();
      await auth.close();
    },
  };
}

export function fakeBrowsers(): Browsers {
  return { loopback: fakeBrowser(true), paste: fakeBrowser(false) };
}

function fakeBrowser(loopback: boolean): Browser {
  return {
    loopback,
    async open(authorizationUrl) {
      const landed = await fetch(await follow(authorizationUrl));
      await landed.body?.cancel();
    },
    paste: follow,
  };
}

async function follow(authorizationUrl: string): Promise<string> {
  const response = await fetch(authorizationUrl, { redirect: "manual" });
  const location = response.headers.get("location");
  if (location === null) {
    const body = await response.text();
    throw new Error(`the authorization endpoint answered ${String(response.status)}: ${body.slice(0, 200)}`);
  }
  await response.body?.cancel();
  return location;
}
