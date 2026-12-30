import { FleetSyncError, postFleetAction } from "./client"
import type { FleetSyncClientOptions } from "./client"

export interface VendorPackage {
  order_id: string
  shop_id: string
  code: string
  status: string
  ready_at: string | null
  eta_at: string | null
}

export interface MarkPackageReadyResponse {
  order_id: string
  shop_id: string
  code: string
  status: string
  ready_at: string | null
  eta_at: string | null
  already_ready: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string"
}

/**
 * Runtime validator for the fleet Edge Function `mark-ready` success body.
 * `shop_id` is optional (when present it must be a string); all other fields
 * are required.
 */
export function isValidMarkPackageReadyResponse(
  value: unknown
): value is MarkPackageReadyResponse {
  if (!isRecord(value)) return false
  if (!isNonEmptyString(value.order_id)) return false
  if (value.shop_id !== undefined && typeof value.shop_id !== "string") {
    return false
  }
  if (!isNonEmptyString(value.code)) return false
  if (!isNonEmptyString(value.status)) return false
  if (typeof value.already_ready !== "boolean") return false
  if (!isNullableString(value.ready_at)) return false
  if (!isNullableString(value.eta_at)) return false
  return true
}

/**
 * Fetch fleet package status for a shop's orders via the fleet Edge Function
 * `vendor-status` action. Single attempt: callers can degrade gracefully and
 * should not multiply upstream latency on an optional status overlay.
 */
export async function fetchVendorPackages(
  input: { shopId: string; orderIds: string[] },
  options: FleetSyncClientOptions = {}
): Promise<{ packages: VendorPackage[] }> {
  const response = await postFleetAction(
    "vendor-status",
    { shop_id: input.shopId, order_ids: input.orderIds },
    { maxAttempts: 1, timeoutMs: 5000, ...options }
  )

  if (!isRecord(response) || !Array.isArray(response.packages)) {
    throw new FleetSyncError(
      "Vendor status response was malformed",
      { status: null, code: "protocol_error", retryable: false }
    )
  }

  return { packages: response.packages as VendorPackage[] }
}

/**
 * Mark a vendor package ready for pickup via the fleet Edge Function
 * `mark-ready` action. Retries once on transient upstream failures.
 */
export async function markPackageReady(
  input: { shopId: string; orderId: string },
  options: FleetSyncClientOptions = {}
): Promise<MarkPackageReadyResponse> {
  const response = await postFleetAction(
    "mark-ready",
    { shop_id: input.shopId, order_id: input.orderId },
    { maxAttempts: 2, timeoutMs: 10000, ...options }
  )

  if (!isValidMarkPackageReadyResponse(response)) {
    throw new FleetSyncError(
      "Mark ready response was malformed",
      { status: null, code: "protocol_error", retryable: false }
    )
  }

  return response
}
