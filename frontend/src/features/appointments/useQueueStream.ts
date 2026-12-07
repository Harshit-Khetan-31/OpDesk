"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { API_URL } from "@/lib/api/client";

export type StreamState = "connecting" | "live" | "reconnecting";

/**
 * Opens GET /queue/stream (server-sent events, cookie session) and refreshes the appointment lists whenever
 * the clinic's queue changes. The browser reconnects by itself after the server's `retry: 3000`; every
 * (re)connection and every `resync` event reloads the lists, so nothing that happened in a gap is missed.
 */
export function useQueueStream(): StreamState {
  const qc = useQueryClient();
  const [state, setState] = useState<StreamState>("connecting");
  useEffect(() => {
    const es = new EventSource(`${API_URL}/api/v1/queue/stream`, { withCredentials: true });
    const refresh = () => {
      qc.invalidateQueries({ queryKey: ["appointments"] });
      qc.invalidateQueries({ queryKey: ["queue"] });
    };
    es.onopen = () => {
      setState("live");
      refresh();
    };
    es.onerror = () => setState("reconnecting");
    es.addEventListener("queue", refresh);
    es.addEventListener("resync", refresh);
    return () => es.close();
  }, [qc]);
  return state;
}
