// supabaseClient.ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Suppress specific harmless warnings/errors that spam the console
const originalConsoleError = console.error;
console.error = (...args: any[]) => {
  const msg = args.join(" ").toLowerCase();
  if (
    msg.includes("refresh token not found") ||
    msg.includes("invalid refresh token") ||
    msg.includes("failed to fetch") ||
    msg.includes("lock")
  )
    return;
  if (msg.includes("error checking for updates")) return;
  originalConsoleError.apply(console, args);
};

// Hardcoded Supabase credentials.
// NOTE: Using service_role key on the client is insecure but used here as provided.
const supabaseUrl = "https://gvafdhyudvdymletqjee.supabase.co";
const supabaseAnonKey =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd2YWZkaHl1ZHZkeW1sZXRxamVlIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc2MTkzMDQ3NiwiZXhwIjoyMDc3NTA2NDc2fQ.y_D64FZILeOCFwAbZZaN0TqFVcpD3VSE9nJWPt_ypCc";

/**
 * A robust fetch wrapper that handles common network errors with retries and exponential backoff.
 * Handles Request object cloning safely for Android browsers and mobile WebViews.
 */
async function robustFetch(
  input: string | URL | Request,
  init?: RequestInit,
  retries = 3,
  backoff = 300,
): Promise<Response> {
  let urlStr = "";
  let fetchInput: any = input;
  let fetchInit: RequestInit | undefined = init;

  if (typeof input === "string") {
    urlStr = input;
  } else if (input instanceof URL) {
    urlStr = input.toString();
  } else if (input && typeof input === "object" && "url" in input) {
    urlStr = (input as Request).url;
    try {
      fetchInput = (input as Request).clone();
    } catch (e) {
      fetchInput = urlStr;
    }
  } else {
    urlStr = String(input);
  }

  const isAuthEndpoint = urlStr && urlStr.includes("/auth/v1/");
  const isTransientAuthStatus = (status: number) =>
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (status >= 520 && status <= 526);

  // If browser is offline on an auth endpoint, fail fast as a retryable network error
  if (
    isAuthEndpoint &&
    typeof navigator !== "undefined" &&
    navigator.onLine === false
  ) {
    throw new TypeError("Failed to fetch");
  }

  const isStorageEndpoint = urlStr && urlStr.includes("/storage/v1/");
  let requestAbortController: AbortController | null = null;
  let requestTimeoutId: ReturnType<typeof setTimeout> | null = null;

  if (
    !isStorageEndpoint &&
    !fetchInit?.signal &&
    typeof AbortController !== "undefined"
  ) {
    requestAbortController = new AbortController();
    fetchInit = {
      ...(fetchInit || {}),
      signal: requestAbortController.signal,
    };
    requestTimeoutId = setTimeout(() => {
      requestAbortController?.abort();
    }, 25000);
  }

  try {
    const response = await fetch(fetchInput, fetchInit);

    // VERY IMPORTANT: gotrue-js can permanently destroy the user's persisted session if a token refresh
    // request returns transient 429/5xx errors. Convert them to TypeError("Failed to fetch") on auth
    // endpoints so gotrue-js treats them as retryable offline network errors and preserves the session.
    if (!response.ok && isTransientAuthStatus(response.status)) {
      if (isAuthEndpoint) {
        throw new TypeError("Failed to fetch");
      } else if ([502, 503, 504].includes(response.status) && retries > 0) {
        throw new Error(`HTTP ${response.status}`);
      }
    }

    return response;
  } catch (error) {
    if (requestTimeoutId) {
      clearTimeout(requestTimeoutId);
      requestTimeoutId = null;
    }
    const message = String(error).toLowerCase();
    const isNetworkError =
      message.includes("failed to fetch") ||
      message.includes("network") ||
      message.includes("aborted") ||
      message.includes("abort") ||
      message.includes("timeout") ||
      message.includes("connection") ||
      message.includes("load failed") ||
      (typeof navigator !== "undefined" && navigator.onLine === false);

    if (isAuthEndpoint && isNetworkError) {
      // Ensure AbortError / timeout / WebView network errors all surface as TypeError("Failed to fetch")
      throw new TypeError("Failed to fetch");
    }

    if (isNetworkError && retries > 0 && !isAuthEndpoint) {
      console.warn(
        `robustFetch: Retrying ${urlStr} due to network error: ${message}. Retries left: ${retries}`,
      );
      // Exponential backoff with jitter
      const delay = backoff + Math.random() * backoff;
      await new Promise((resolve) => setTimeout(resolve, delay));
      return robustFetch(input, init, retries - 1, backoff * 2);
    }

    throw error;
  } finally {
    if (requestTimeoutId) {
      clearTimeout(requestTimeoutId);
    }
  }
}

const lockQueues = new Map<string, Promise<any>>();

async function inMemoryLock<T>(
  name: string,
  _acquireTimeout: number,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = lockQueues.get(name) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  lockQueues.set(name, current);
  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    release();
    if (lockQueues.get(name) === current) {
      lockQueues.delete(name);
    }
  }
}

export function clear_supabase_auth_storage(): void {
  try {
    if (typeof window === "undefined") return;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (
        key &&
        ((key.startsWith("sb-") && key.includes("auth-token")) ||
          key === "supabase.auth.token")
      ) {
        localStorage.removeItem(key);
      }
    }
  } catch (e) {
    console.warn("Failed to clear Supabase localStorage keys:", e);
  }
  try {
    if (typeof window !== "undefined") {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const key = sessionStorage.key(i);
        if (
          key &&
          ((key.startsWith("sb-") && key.includes("auth-token")) ||
            key === "supabase.auth.token")
        ) {
          sessionStorage.removeItem(key);
        }
      }
    }
  } catch (e) {
    console.warn("Failed to clear Supabase sessionStorage keys:", e);
  }
}

let supabase: SupabaseClient | null = null;

export function get_supabase_client(): SupabaseClient | null {
  if (supabase) return supabase;

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error("Supabase credentials missing.");
    return null;
  }

  try {
    supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        lockAcquireTimeout: 60000, // Increase to 60 seconds to prevent lock stealing during retries
        // In-memory per-tab lock avoids navigator.locks iframe hangs while serializing refresh & signOut
        lock: inMemoryLock as any,
      } as any,
      global: {
        // Use our robust fetch wrapper for all Supabase requests
        fetch: robustFetch as any,
      },
    });
    return supabase;
  } catch (error) {
    console.error("Supabase init error:", error);
    return null;
  }
}

let serviceSupabase: SupabaseClient | null = null;

export function get_service_supabase_client(): SupabaseClient | null {
  if (serviceSupabase) return serviceSupabase;

  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  try {
    serviceSupabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: robustFetch as any,
      },
    });
    return serviceSupabase;
  } catch (error) {
    console.error("Supabase service client init error:", error);
    return null;
  }
}

