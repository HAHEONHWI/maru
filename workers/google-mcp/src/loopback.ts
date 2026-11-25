const CALLBACK_PATH = "/oauth/callback";

/** Maru's sign-in redirect: http on 127.0.0.1 or localhost, any port, path /oauth/callback. */
export function loopbackCallback(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "http:") return false;
  if (url.username !== "" || url.password !== "") return false;
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") return false;
  if (url.pathname !== CALLBACK_PATH) return false;
  if (url.search !== "" || url.hash !== "") return false;
  return true;
}
