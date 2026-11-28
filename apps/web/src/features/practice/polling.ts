import { useEffect, useState } from "react";

/**
 * Card 59: adaptive Practice hub polling. The bootstrap payload is broad
 * (seasons, rooms, directory, awards, trends), so a flat 15s poll wastes
 * worker/D1 work on idle or hidden tabs. Poll fast only while the viewer
 * has a room worth keeping fresh, slow down when idle, and pause entirely
 * while the tab is hidden (returning to the tab refetches on focus, and
 * the interval resumes from the visibility state).
 */
export const FAST_POLL_MS = 15_000;
export const NATIVE_FAST_POLL_MS = 60_000;
export const IDLE_POLL_MS = 60_000;
export const NATIVE_IDLE_POLL_MS = 120_000;

export function hasLiveRoom(rooms: { status: string }[] | undefined): boolean {
  return !!rooms?.some(room => room.status === "Playing" || room.status === "Lobby");
}

export function bootstrapPollInterval(input: { hasLiveRoom: boolean; hidden: boolean; nativeCloudflare: boolean }): number | false {
  if (input.hidden) return false;
  if (input.hasLiveRoom) return input.nativeCloudflare ? NATIVE_FAST_POLL_MS : FAST_POLL_MS;
  return input.nativeCloudflare ? NATIVE_IDLE_POLL_MS : IDLE_POLL_MS;
}

/** Tracks document.hidden reactively so query options can re-evaluate on visibility changes. */
export function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.visibilityState === "hidden");
  useEffect(() => {
    const onChange = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return hidden;
}
