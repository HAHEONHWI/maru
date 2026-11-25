import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchLike } from "../providers/index.js";
import {
  readLatest,
  RELEASE_CHECK_INTERVAL_MS,
  releaseFeedUrl,
  startReleaseCheck,
} from "./check.js";

afterEach(() => {
  vi.useRealTimers();
});

function feed(answers: unknown[]): { fetch: FetchLike; urls: string[] } {
  const urls: string[] = [];
  const fetch = ((url: string) => {
    urls.push(url);
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(new Response(JSON.stringify(next), { status: 200 }));
  }) as unknown as FetchLike;
  return { fetch, urls };
}

describe("startReleaseCheck", () => {
  it("checks on start and every 30 minutes, and reports a newer release once", async () => {
    vi.useFakeTimers();
    const { fetch, urls } = feed([
      { latest: "0.1.0", minSupported: "0.1.0" },
      { latest: "0.2.0", minSupported: "0.1.0" },
      { latest: "0.2.0", minSupported: "0.1.0" },
    ]);
    const onNewer = vi.fn();
    const check = startReleaseCheck({
      fetch,
      feedUrl: "https://feed.example.com/desktop/0/latest/",
      current: () => "0.1.0",
      onNewer,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(urls).toEqual([
      "https://feed.example.com/desktop/0/latest/support.json",
    ]);
    expect(check.latest()).toBe("0.1.0");
    expect(onNewer).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(RELEASE_CHECK_INTERVAL_MS - 1);
    expect(urls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(urls).toHaveLength(2);
    expect(check.latest()).toBe("0.2.0");
    expect(onNewer).toHaveBeenCalledWith("0.2.0");

    await vi.advanceTimersByTimeAsync(RELEASE_CHECK_INTERVAL_MS);
    expect(urls).toHaveLength(3);
    expect(onNewer).toHaveBeenCalledTimes(1);

    check.stop();
    await vi.advanceTimersByTimeAsync(RELEASE_CHECK_INTERVAL_MS * 2);
    expect(urls).toHaveLength(3);
  });

  it("keeps the last answer when a read fails", async () => {
    vi.useFakeTimers();
    const { fetch } = feed([
      { latest: "0.2.0", minSupported: "0.1.0" },
      new Error("offline"),
    ]);
    const check = startReleaseCheck({
      fetch,
      feedUrl: "https://feed.example.com",
      current: () => "0.1.0",
      onNewer: () => undefined,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(RELEASE_CHECK_INTERVAL_MS);
    expect(check.latest()).toBe("0.2.0");
    check.stop();
  });
});

describe("readLatest", () => {
  it("accepts only a release version", async () => {
    await expect(
      readLatest(feed([{ latest: "soon" }]).fetch, "https://feed.example.com"),
    ).resolves.toBeNull();
    await expect(
      readLatest(feed([[]]).fetch, "https://feed.example.com"),
    ).resolves.toBeNull();
    await expect(
      readLatest(
        feed([{ latest: "0.3.0-beta.2" }]).fetch,
        "https://feed.example.com",
      ),
    ).resolves.toBe("0.3.0-beta.2");
  });

  it("reads the beta feed only when the channel says so", () => {
    expect(releaseFeedUrl({})).toMatch(/\/desktop\/0\/latest$/);
    expect(releaseFeedUrl({ MARU_CHANNEL: "beta" })).toMatch(
      /\/desktop\/0\/beta$/,
    );
  });
});
