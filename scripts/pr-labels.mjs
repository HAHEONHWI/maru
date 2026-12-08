#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { githubApi, githubPages, pullRequestFromEvent } from "./pr-rules.mjs";

/**
 * @typedef {"type" | "area" | "priority"} LabelKind
 * @typedef {{ title: string, current: readonly string[], issueLabels: readonly (readonly string[])[], existing: readonly string[] }} LabelInput
 */

export const LABEL_KINDS = /** @type {const} */ (["type", "area", "priority"]);
export const DEFAULT_PRIORITY = "priority:p2";

export const TYPE_LABELS = {
  feat: "type:feature",
  fix: "type:bug",
  perf: "type:bug",
  revert: "type:bug",
  docs: "type:docs",
  refactor: "type:chore",
  test: "type:chore",
  style: "type:chore",
  ci: "type:chore",
  build: "type:chore",
  chore: "type:chore",
};

export const SCOPE_AREAS = {
  server: "area:assistant",
  protocol: "area:assistant",
  site: "area:web",
  spec: "area:docs",
  adr: "area:docs",
  ci: "area:infra",
  release: "area:infra",
  scripts: "area:infra",
  deps: "area:infra",
  install: "area:infra",
  build: "area:infra",
};

export const TYPE_AREAS = {
  docs: "area:docs",
  ci: "area:infra",
};

const TITLE = /^([a-z]+)(?:\(([a-z0-9][a-z0-9-]*)\))?!?: /;
const ISSUE_LINKS = /\b(?:Closes|Fixes|Resolves|Part of) #(\d+)/gi;

/** @param {string} body */
export function linkedIssues(body) {
  return [...new Set([...body.matchAll(ISSUE_LINKS)].map((match) => Number(match[1])))];
}

/** @param {string} title @returns {Partial<Record<LabelKind, string>>} */
export function titleLabels(title) {
  const match = TITLE.exec(title);
  if (!match || !Object.hasOwn(TYPE_LABELS, match[1])) return { priority: DEFAULT_PRIORITY };
  const [, type, scope] = match;
  const area = scope ? (Object.hasOwn(SCOPE_AREAS, scope) ? SCOPE_AREAS[scope] : `area:${scope}`) : TYPE_AREAS[type];
  return { type: TYPE_LABELS[type], ...(area ? { area } : {}), priority: DEFAULT_PRIORITY };
}

/** @param {LabelInput} input */
export function labelsToAdd({ title, current, issueLabels, existing }) {
  const fromTitle = titleLabels(title);
  const known = new Set(existing);
  const added = [];
  for (const kind of LABEL_KINDS) {
    const ofKind = (/** @type {string} */ label) => label.startsWith(`${kind}:`) && known.has(label);
    if (current.some((label) => label.startsWith(`${kind}:`))) continue;
    const fromIssue = issueLabels.map((labels) => labels.filter(ofKind)).find((labels) => labels.length > 0);
    if (fromIssue) added.push(...fromIssue);
    else if (fromTitle[kind] && ofKind(fromTitle[kind])) added.push(fromTitle[kind]);
  }
  return added;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const { number } = pullRequestFromEvent();
  const pr = await githubApi(`/repos/${repo}/pulls/${number}`);
  const issueLabels = [];
  for (const issue of linkedIssues(pr.body ?? "")) {
    const labels = await githubApi(`/repos/${repo}/issues/${issue}/labels`).catch(() => []);
    issueLabels.push(labels.map((label) => label.name));
  }
  const existing = (await githubPages(`/repos/${repo}/labels`)).map((label) => label.name);
  const labels = labelsToAdd({
    title: pr.title ?? "",
    current: pr.labels.map((label) => label.name),
    issueLabels,
    existing,
  });
  if (labels.length > 0) {
    await githubApi(`/repos/${repo}/issues/${number}/labels`, { method: "POST", body: JSON.stringify({ labels }) });
  }
  console.log(labels.length > 0 ? `added ${labels.join(", ")}` : "no labels to add");
}
