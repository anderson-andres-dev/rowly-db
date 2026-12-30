import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { createResultWatch, type WatchPause, type WatchPort } from "./resultWatch";

type Read = Awaited<ReturnType<WatchPort["read"]>["done"]>;

function port(over: Partial<WatchPort> = {}) {
  const state = { sql: "SELECT 1" as string | null, paused: null as WatchPause | null };
  const cancel = vi.fn();
  const fake = {
    sql: () => state.sql,
    paused: () => state.paused,
    read: vi.fn(() => ({ done: Promise.resolve<Read>({ type: "unchanged" }), cancel })),
    failed: vi.fn(),
    ...over,
  };
  return { state, cancel, fake };
}

describe("resultWatch", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("reads once per interval until stopped", async () => {
    const { fake } = port();
    const watch = createResultWatch(fake);
    watch.start("a", 2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fake.read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2001);
    expect(fake.read).toHaveBeenCalledTimes(2);
    watch.stop("a");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.read).toHaveBeenCalledTimes(2);
    expect(get(watch.watching)).toEqual({});
  });

  it("never overlaps a slow read, and cancels it when stopped", async () => {
    const { fake, cancel } = port();
    fake.read = vi.fn(() => ({ done: new Promise<Read>(() => {}), cancel }));
    const watch = createResultWatch(fake);
    watch.start("a", 1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fake.read).toHaveBeenCalledTimes(1);
    watch.stop("a");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("waits while paused and goes on afterwards", async () => {
    const { fake, state } = port();
    const watch = createResultWatch(fake);
    state.paused = "editing";
    watch.start("a", 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.read).not.toHaveBeenCalled();
    expect(get(watch.watching).a.paused).toBe("editing");
    state.paused = null;
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.read).toHaveBeenCalledTimes(1);
  });

  it("stops when the result is now another query", async () => {
    const { fake, state } = port();
    const watch = createResultWatch(fake);
    watch.start("a", 1);
    state.sql = "SELECT 2";
    await vi.advanceTimersByTimeAsync(3000);
    expect(fake.read).not.toHaveBeenCalled();
    expect(get(watch.watching)).toEqual({});
  });

  it("stops at the first error and reports it", async () => {
    const { fake } = port();
    fake.read = vi.fn(() => ({ done: Promise.resolve<Read>({ type: "failed", message: "gone" }), cancel: () => {} }));
    const watch = createResultWatch(fake);
    watch.start("a", 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.read).toHaveBeenCalledTimes(1);
    expect(fake.failed).toHaveBeenCalledWith("a", "gone");
    expect(get(watch.watching)).toEqual({});
  });

  it("follows a tab that changes key", async () => {
    const { fake } = port();
    const watch = createResultWatch(fake);
    watch.start("a", 1);
    watch.moved("a", "a#pin1");
    await vi.advanceTimersByTimeAsync(1000);
    expect(fake.read).toHaveBeenCalledWith("a#pin1");
    expect(Object.keys(get(watch.watching))).toEqual(["a#pin1"]);
  });
});
