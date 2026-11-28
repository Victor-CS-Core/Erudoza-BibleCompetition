import { describe, expect, it } from "vitest";
import { bootstrapPollInterval, hasLiveRoom } from "./polling";

describe("bootstrapPollInterval (card 59)", () => {
  it("pauses entirely while the tab is hidden, whatever the room state", () => {
    expect(bootstrapPollInterval({ hasLiveRoom: true, hidden: true, nativeCloudflare: false })).toBe(false);
    expect(bootstrapPollInterval({ hasLiveRoom: false, hidden: true, nativeCloudflare: false })).toBe(false);
    expect(bootstrapPollInterval({ hasLiveRoom: true, hidden: true, nativeCloudflare: true })).toBe(false);
  });

  it("polls fast while the viewer has an active or lobby room", () => {
    expect(bootstrapPollInterval({ hasLiveRoom: true, hidden: false, nativeCloudflare: false })).toBe(15_000);
    expect(bootstrapPollInterval({ hasLiveRoom: true, hidden: false, nativeCloudflare: true })).toBe(60_000);
  });

  it("polls slowly when idle — no live room to keep fresh", () => {
    expect(bootstrapPollInterval({ hasLiveRoom: false, hidden: false, nativeCloudflare: false })).toBe(60_000);
    expect(bootstrapPollInterval({ hasLiveRoom: false, hidden: false, nativeCloudflare: true })).toBe(120_000);
  });
});

describe("hasLiveRoom (card 59)", () => {
  it("is true for Playing or Lobby rooms only", () => {
    expect(hasLiveRoom([{ status: "Playing" }])).toBe(true);
    expect(hasLiveRoom([{ status: "Lobby" }])).toBe(true);
    expect(hasLiveRoom([{ status: "Finished" }, { status: "Lobby" }])).toBe(true);
    expect(hasLiveRoom([{ status: "Finished" }])).toBe(false);
    expect(hasLiveRoom([])).toBe(false);
    expect(hasLiveRoom(undefined)).toBe(false);
  });
});
