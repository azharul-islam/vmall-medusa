import type { FleetOrderPayload, LoggerLike } from "./types"

const DEFAULT_FLEET_SYNC_URL =
  "https://gihholkkldiwqnlnjwab.supabase.co/functions/v1/fleet-sync"

const RETRYABLE_STATUSES = new Set([408, 425, 429, 502, 503, 504])
const DEFAULT_MAX_ATTEMPTS = 4
const DEFAULT_BASE_DELAY_MS = 200
const DEFAULT_TIMEOUT_MS = 10_000
const BODY_EXCERPT_MAX = 300

export interface FleetSyncErrorOptions {
  status?: number | null
  code: string
  retryable: boolean
  detail?: string
}

export class FleetSyncError extends Error {
  status: number | null
  code: string
  retryable: boolean
  detail?: string

  constructor(message: string, options: FleetSyncErrorOptions) {
    super(message)
    this.name = "FleetSyncError"
    this.status = options.status ?? null
    this.code = options.code
    this.retryable = options.retryable
    this.detail = options.detail
    Object.setPrototypeOf(this, FleetSyncError.prototype)
  }
}

export interface FleetSyncClientOptions {
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  logger?: LoggerLike
  env?: Record<string, string | undefined>
  random?: () => number
  baseDelayMs?: number
  maxAttempts?: number
  timeoutMs?: number
}

const anonWarnedLoggers = new WeakSet<object>()
let fallbackAnonWarned = false

function warnAnonMissingOnce(
  logger: LoggerLike | undefined,
  message: string
): void {
  if (!logger) return
  if (typeof logger === "object" && logger !== null) {
    if (anonWarnedLoggers.has(logger)) return
    anonWarnedLoggers.add(logger)
  } else {
    if (fallbackAnonWarned) return
    fallbackAnonWarned = true
  }
  logger.warn(message)
}

export function resolveFleetSyncUrl(
  env: Record<string, string | undefined> = process.env
): string {
  const explicit = env.SUPABASE_FLEET_SYNC_URL?.trim()
  if (explicit) return explicit

  const edge = env.SUPABASE_EDGE_FUNCTION_URL?.trim()
  if (edge) {
    const replaced = edge.replace(/\/sync-products\/?$/, "/fleet-sync")
    if (replaced !== edge) return replaced
  }

  return DEFAULT_FLEET_SYNC_URL
}

/**
 * Build the fleet-sync Edge Function URL for an `action` query parameter.
 * Normalizes the base with the URL API: trims trailing slashes from the path,
 * sets (replaces) the `action` parameter, and preserves other query params and
 * any fragment.
 */
export function resolveFleetActionUrl(
  action: string,
  env: Record<string, string | undefined> = process.env
): string {
  const base = resolveFleetSyncUrl(env)
  const url = new URL(base)
  url.pathname = url.pathname.replace(/\/+$/, "")
  url.searchParams.set("action", action)
  return url.toString()
}

function truncateBody(body: string): string {
  if (body.length <= BODY_EXCERPT_MAX) return body
  return `${body.slice(0, BODY_EXCERPT_MAX)}...`
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

interface FleetTransportRequest {
  url: string
  body: string
  /** Log tag prefix, e.g. `fleet_sync` or `fleet_action`. */
  logTag: string
  /** Human-readable label used in error messages. */
  label: string
}

async function postFleetJson(
  request: FleetTransportRequest,
  options: FleetSyncClientOptions = {}
): Promise<any> {
  const env = options.env ?? process.env
  const logger = options.logger
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const sleep = options.sleep ?? defaultSleep
  const random = options.random ?? Math.random
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  const secret = (env.SUPABASE_WEBHOOK_SECRET ?? "").trim()
  if (!secret) {
    throw new FleetSyncError(
      "SUPABASE_WEBHOOK_SECRET is not configured",
      { status: null, code: "missing_secret", retryable: false }
    )
  }

  const anonKey = (env.SUPABASE_ANON_KEY ?? "").trim()
  if (!anonKey) {
    warnAnonMissingOnce(logger, `${request.logTag}_anon_key_missing`)
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(anonKey ? { Authorization: `Bearer ${anonKey}` } : {}),
    "x-webhook-secret": secret,
  }
  const body = request.body

  const delayForAttempt = (attempt: number): number =>
    baseDelayMs * Math.pow(2, attempt - 1) + random() * 200

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let response: Response
    try {
      const signal =
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(timeoutMs)
          : undefined
      response = await fetchImpl(request.url, {
        method: "POST",
        headers,
        body,
        signal,
      })
    } catch (err: any) {
      const isTimeout =
        err?.name === "TimeoutError" || err?.name === "AbortError"
      const code = isTimeout ? "timeout" : "network_error"
      const fleetErr = new FleetSyncError(
        `${request.label} ${isTimeout ? "timed out" : "network error"}`,
        { status: null, code, retryable: true }
      )
      if (attempt >= maxAttempts) throw fleetErr
      const delay = delayForAttempt(attempt)
      logger?.warn(
        `${request.logTag}_retry attempt=${attempt}/${maxAttempts} delay_ms=${Math.round(delay)} code=${code}`
      )
      await sleep(delay)
      continue
    }

    const status = response.status
    const ok =
      typeof response.ok === "boolean"
        ? response.ok
        : status >= 200 && status < 300

    let rawText = ""
    try {
      rawText = await response.text()
    } catch {
      if (ok) {
        throw new FleetSyncError(
          `${request.label} response could not be read (status ${status})`,
          { status, code: "protocol_error", retryable: false }
        )
      }
      rawText = ""
    }

    if (ok) {
      try {
        return JSON.parse(rawText)
      } catch {
        const detail = truncateBody(rawText)
        throw new FleetSyncError(
          `${request.label} returned invalid JSON (status ${status})`,
          { status, code: "invalid_json", retryable: false, detail }
        )
      }
    }

    const detail = truncateBody(rawText)
    const code = `http_${status}`
    const retryable = RETRYABLE_STATUSES.has(status)
    const fleetErr = new FleetSyncError(
      `${request.label} failed with status ${status} (${code})${detail ? `: ${detail}` : ""}`,
      { status, code, retryable, detail }
    )

    if (!retryable || attempt >= maxAttempts) {
      throw fleetErr
    }

    const delay = delayForAttempt(attempt)
    logger?.warn(
      `${request.logTag}_retry attempt=${attempt}/${maxAttempts} delay_ms=${Math.round(delay)} status=${status} code=${code}`
    )
    await sleep(delay)
  }

  throw new FleetSyncError(`${request.label} failed after retries`, {
    status: null,
    code: "retries_exhausted",
    retryable: true,
  })
}

export async function postFleetSync(
  payload: FleetOrderPayload,
  options: FleetSyncClientOptions = {}
): Promise<any> {
  const env = options.env ?? process.env
  return postFleetJson(
    {
      url: resolveFleetSyncUrl(env),
      body: JSON.stringify(payload),
      logTag: "fleet_sync",
      label: "Fleet sync",
    },
    options
  )
}

/**
 * Generic fleet Edge Function action transport (POST `?action=<action>`).
 * Uses the same auth headers, timeout, retry and safe logging as fleet sync.
 */
export async function postFleetAction(
  action: string,
  body: unknown,
  options: FleetSyncClientOptions = {}
): Promise<any> {
  const env = options.env ?? process.env
  return postFleetJson(
    {
      url: resolveFleetActionUrl(action, env),
      body: body === undefined ? "{}" : JSON.stringify(body),
      logTag: "fleet_action",
      label: "Fleet action",
    },
    options
  )
}
