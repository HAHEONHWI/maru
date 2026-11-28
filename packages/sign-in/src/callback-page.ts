import { createHash } from "node:crypto";

export type CallbackLanguage = "en" | "ko";

export type CallbackState = "ok" | "failed" | "received";

export type CallbackResult = {
  readonly ok: boolean;
  readonly title?: string;
  readonly message?: string;
  readonly detail?: string;
};

export type LoopbackPage = {
  readonly returnUrl?: string;
  readonly language?: CallbackLanguage;
  readonly result?: Promise<CallbackResult>;
};

export type CallbackPageInput = {
  readonly state: CallbackState;
  readonly language: CallbackLanguage;
  readonly title?: string;
  readonly message?: string;
  readonly detail?: string;
  readonly returnUrl?: string;
};

export const RETURN_SCHEME = "maru:";

export const CALLBACK_TEXT = {
  en: {
    okTitle: "Signed in",
    okMessage: "Go back to Maru to keep going.",
    failedTitle: "Sign-in failed",
    failedMessage: "Go back to Maru to see why, then try again.",
    receivedTitle: "Back to Maru",
    receivedMessage: "Maru is finishing the sign-in. Go back to Maru to see the result.",
    details: "Details",
    open: "Open Maru",
    close: "You can close this tab.",
  },
  ko: {
    okTitle: "로그인했어요",
    okMessage: "Maru로 돌아가 이어서 하세요.",
    failedTitle: "로그인하지 못했어요",
    failedMessage: "Maru로 돌아가 이유를 확인하고 다시 시도하세요.",
    receivedTitle: "Maru로 돌아가세요",
    receivedMessage: "Maru가 로그인을 마무리하고 있어요. Maru로 돌아가 결과를 확인하세요.",
    details: "자세히",
    open: "Maru 열기",
    close: "이 탭은 닫아도 돼요.",
  },
} as const satisfies Record<CallbackLanguage, Record<string, string>>;

export const CALLBACK_SCRIPT =
  'try{var a=document.getElementById("open");if(a&&!sessionStorage.getItem("maru-return")){sessionStorage.setItem("maru-return","1");location.href=a.href}}catch(e){}';

export const CALLBACK_CSP = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash("sha256").update(CALLBACK_SCRIPT).digest("base64")}'; img-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`;

const STYLE = `:root{color-scheme:light dark;--bg:#fcfcfc;--card:#ffffff;--ink:#1c1c1c;--muted:#525252;--line:rgba(28,28,28,.12);--accent:#38bdf8;--on-accent:#0e0e0e;--on-mark:#ffffff;--ok:#059669;--err:#c82532}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--card:#1f1f1f;--ink:#f5f5f5;--muted:#c1c1c1;--line:rgba(245,245,245,.12);--on-mark:#121212;--ok:#34d399;--err:#ff6463}}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
html{height:100%}
body{background:var(--bg);color:var(--ink);font:15px/1.5 Geist,-apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Noto Sans KR",sans-serif;display:flex;padding:16px}
main{margin:auto;width:100%;max-width:420px;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:28px 24px;text-align:center}
.mark{width:40px;height:40px;border-radius:50%;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:600;color:var(--on-mark)}
.ok .mark{background:var(--ok)}
.failed .mark{background:var(--err)}
.received .mark{background:var(--muted)}
h1{font-size:19px;font-weight:600;margin:0 0 8px;overflow-wrap:anywhere}
p{margin:0 0 6px;color:var(--muted);overflow-wrap:anywhere}
.detail{font-size:13px;margin-top:10px;text-align:left;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;max-height:160px;overflow:auto}
.open{display:inline-block;margin-top:18px;padding:9px 18px;border-radius:8px;background:var(--accent);color:var(--on-accent);font-weight:600;text-decoration:none}
.open:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.close{font-size:13px;margin-top:14px}`;

export function callbackLanguage(acceptLanguage: string | undefined): CallbackLanguage {
  if (acceptLanguage === undefined) return "en";
  const ranked = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [tag = "", ...rest] = part.trim().split(";");
      const q = rest.map((item) => item.trim()).find((item) => item.startsWith("q="));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.toLowerCase(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((entry) => entry.tag.length > 0 && entry.weight > 0)
    .sort((left, right) => right.weight - left.weight || left.index - right.index);
  for (const entry of ranked) {
    if (entry.tag === "ko" || entry.tag.startsWith("ko-")) return "ko";
    if (entry.tag === "en" || entry.tag.startsWith("en-")) return "en";
  }
  return "en";
}

export function returnUrlOf(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === RETURN_SCHEME ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function callbackPage(input: CallbackPageInput): string {
  const text = CALLBACK_TEXT[input.language];
  const title = clean(input.title) ?? defaultTitle(input.state, input.language);
  const message = clean(input.message) ?? defaultMessage(input.state, input.language);
  const detail = clean(input.detail);
  const returnUrl = returnUrlOf(input.returnUrl);
  const mark = input.state === "ok" ? "✓" : input.state === "failed" ? "!" : "→";
  return [
    "<!doctype html>",
    `<html lang="${input.language}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)} · Maru</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    `<body><main class="${input.state}" data-state="${input.state}">`,
    `<div class="mark" aria-hidden="true">${mark}</div>`,
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="message">${escapeHtml(message)}</p>`,
    detail === undefined ? "" : `<p class="detail"><span>${escapeHtml(text.details)}: </span>${escapeHtml(detail)}</p>`,
    returnUrl === undefined ? "" : `<a class="open" id="open" href="${escapeHtml(returnUrl)}">${escapeHtml(text.open)}</a>`,
    `<p class="close">${escapeHtml(text.close)}</p>`,
    "</main>",
    returnUrl === undefined ? "" : `<script>${CALLBACK_SCRIPT}</script>`,
    "</body></html>",
  ].join("");
}

function defaultTitle(state: CallbackState, language: CallbackLanguage): string {
  const text = CALLBACK_TEXT[language];
  if (state === "ok") return text.okTitle;
  if (state === "failed") return text.failedTitle;
  return text.receivedTitle;
}

function defaultMessage(state: CallbackState, language: CallbackLanguage): string {
  const text = CALLBACK_TEXT[language];
  if (state === "ok") return text.okMessage;
  if (state === "failed") return text.failedMessage;
  return text.receivedMessage;
}

function clean(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0) return undefined;
  return trimmed.length > 600 ? `${trimmed.slice(0, 600)}…` : trimmed;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
