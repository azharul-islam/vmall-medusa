import {
  isValidMarkPackageReadyResponse,
  markPackageReady,
  type MarkPackageReadyResponse,
} from "../fleet/vendor-client"
import type { GraphQuery, LoggerLike } from "../fleet/types"
import { isMissingShopOrderTableError, normalizeShopId } from "./orders"

const MAX_ORDER_ID_LENGTH = 128

export interface MarkOrderReadyDeps {
  markReady?: (input: {
    shopId: string
    orderId: string
  }) => Promise<MarkPackageReadyResponse>
}

function safeErrorCode(error: any): string {
  return typeof error?.code === "string" && error.code
    ? error.code
    : "unexpected_error"
}

export function mapMarkReadyBridgeError(error: any): {
  status: number
  body: Record<string, unknown>
} {
  const upstreamStatus =
    typeof error?.status === "number" ? error.status : null
  if (upstreamStatus === 404) {
    return { status: 404, body: { error: "package_not_found" } }
  }
  if (upstreamStatus === 409) {
    return { status: 409, body: { error: "package_not_markable" } }
  }
  // 422/401/403/500/502/503/504, timeout, network, missing_secret,
  // invalid_json/protocol_error and unexpected failures all degrade to 502.
  return { status: 502, body: { error: "fleet_unavailable" } }
}

export async function handleMarkOrderReady(
  args: {
    shopId: string
    orderId: string
    query: GraphQuery
    logger?: LoggerLike
  },
  deps: MarkOrderReadyDeps = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { query, logger } = args
  // Missing/invalid shop context maps to 403 { error: "shop_not_found" }
  // (same shape as the vendor orders handler).
  const shopId = normalizeShopId(args.shopId)
  if (!shopId) {
    logger?.warn("vendor_ready_shop_context_missing")
    return { status: 403, body: { error: "shop_not_found" } }
  }
  const orderId =
    typeof args.orderId === "string" ? args.orderId.trim() : ""

  if (orderId.length === 0 || orderId.length > MAX_ORDER_ID_LENGTH) {
    return { status: 400, body: { error: "invalid_order_id" } }
  }

  // Ownership check: the order must have a shop_order link for this shop.
  try {
    const result = await query.graph({
      entity: "shop_order",
      fields: ["shop_id", "order_id"],
      filters: { shop_id: shopId, order_id: orderId },
    })
    const rows = Array.isArray(result?.data) ? result.data : []
    // Strict check: both shop_id and order_id must match. Never treat a
    // missing/null field as a wildcard match.
    const owned = rows.some((row: any) => {
      if (!row || typeof row !== "object") return false
      return row.shop_id === shopId && row.order_id === orderId
    })
    if (!owned) {
      return { status: 404, body: { error: "order_not_found" } }
    }
  } catch (error: any) {
    if (isMissingShopOrderTableError(error)) {
      logger?.warn("vendor_order_lookup_link_table_missing")
      return { status: 503, body: { error: "shop_orders_unavailable" } }
    }
    logger?.error(
      `vendor_order_lookup_failed order_id=${orderId} status=${typeof error?.status === "number" ? error.status : "none"} code=${safeErrorCode(error)}`
    )
    return { status: 500, body: { error: "order_lookup_failed" } }
  }

  const markReady = deps.markReady ?? markPackageReady

  let result: MarkPackageReadyResponse
  try {
    result = await markReady({ shopId, orderId })
  } catch (error: any) {
    const upstreamStatus =
      typeof error?.status === "number" ? error.status : null
    const code = safeErrorCode(error)
    // Log only the order id, upstream status and error code: never the
    // response body/detail (it may echo customer or shop data).
    logger?.error(
      `vendor_fleet_ready_failed order_id=${orderId} status=${upstreamStatus ?? "none"} code=${code}`
    )
    return mapMarkReadyBridgeError(error)
  }

  // Defensively validate the upstream response before building the 200 body.
  if (!isValidMarkPackageReadyResponse(result)) {
    logger?.error(`vendor_fleet_ready_invalid_response order_id=${orderId}`)
    return { status: 502, body: { error: "fleet_unavailable" } }
  }

  // Keep the response allowlisted to the fields the vendor UI consumes.
  const body: Record<string, unknown> = {
    order_id: result.order_id,
    already_ready: result.already_ready,
    package: {
      code: result.code,
      status: result.status,
      ready_at: result.ready_at,
      eta_at: result.eta_at,
    },
  }

  return { status: 200, body }
}
