"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export async function api<T = any>(
  path: string,
  init: RequestInit & { json?: unknown; idempotent?: boolean } = {},
): Promise<T> {
  const { json, idempotent, ...rest } = init;
  const headers: Record<string, string> = {
    ...(rest.headers as Record<string, string>),
  };
  if (json !== undefined) headers["content-type"] = "application/json";
  // Costly writes carry an idempotency key so a double click or retry never charges twice.
  if (idempotent) headers["idempotency-key"] = crypto.randomUUID();
  let response: Response;
  try {
    response = await fetch(path, {
      ...rest,
      headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch {
    throw new ApiError(
      0,
      navigator.onLine === false
        ? "You appear to be offline. Check your connection and try again."
        : "Could not reach the server. Try again.",
    );
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error || `Request failed (${response.status})`,
      data.code,
    );
  return data as T;
}

/** Loads JSON from an API path; optional polling while `poll` returns true for the latest data. */
export function useApi<T = any>(
  path: string | null,
  options: { poll?: (data: T) => boolean; interval?: number } = {},
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const pollRef = useRef(options.poll);
  useEffect(() => {
    pollRef.current = options.poll;
  }, [options.poll]);
  const load = useCallback(async () => {
    if (!path) return;
    const version = ++requestVersion.current;
    try {
      const next = await api<T>(path);
      if (version !== requestVersion.current) return;
      setData(next);
      setError(null);
      return next;
    } catch (e) {
      if (version === requestVersion.current) setError(e as ApiError);
    } finally {
      if (version === requestVersion.current) {
        setLoading(false);
        setLoadedPath(path);
      }
    }
  }, [path]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let live = true;
    const tick = async () => {
      const next = await load();
      if (live && next && pollRef.current?.(next))
        timer = setTimeout(tick, options.interval ?? 3000);
    };
    void tick();
    return () => {
      live = false;
      requestVersion.current++;
      if (timer) clearTimeout(timer);
    };
  }, [load, options.interval]);
  return {
    data: loadedPath === path ? data : null,
    error: loadedPath === path ? error : null,
    loading: !!path && (loading || loadedPath !== path),
    reload: load,
    setData,
  };
}

export const fmtDate = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "—";
export function timeAgo(value: string | null | undefined) {
  if (!value) return "—";
  const s = (Date.now() - new Date(value).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(value);
}
