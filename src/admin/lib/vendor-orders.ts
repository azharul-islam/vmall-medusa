/**
 * Pure helpers for the vendor orders dashboard.
 *
 * Kept free of React / DOM / SDK imports so the decision logic can be unit
 * tested in the Jest node environment.
 */

export interface VendorOrderItem {
  id: string | null
  title: string | null
  product_title: string | null
  variant_title: string | null
  variant_sku: string | null
  quantity: number | null
  thumbnail: string | null
  unit_price: number | string | null
}

export interface VendorCustomerArea {
  city: string | null
  province: string | null
}

export interface VendorOrderSummary {
  id: string | null
  display_id: string | number | null
  total: number | string | null
  currency_code: string | null
  status: string | null
  created_at: string | Date | null
  items: VendorOrderItem[]
  customer_area: VendorCustomerArea | null
}

export interface VendorFleetStatus {
  code: string | null
  status: string | null
  ready_at: string | null
  eta_at: string | null
}

export interface VendorOrder {
  shop_id: string | null
  order_id: string | null
  payout_status: string | null
  payout_amount: number | string | null
  commission_amount: number | string | null
  order: VendorOrderSummary
  fleet: VendorFleetStatus | null
}

export interface VendorOrdersResponse {
  orders: VendorOrder[]
  fleet_unavailable: boolean
}

export interface MarkOrderReadyResponse {
  order_id: string
  already_ready: boolean
  package: {
    code: string | null
    status: string | null
    ready_at: string | null
    eta_at: string | null
  }
}

export const VENDOR_SESSION_EXPIRED_MESSAGE =
  "Your session has expired. Please sign in again."

export const VENDOR_ORDERS_UNAVAILABLE_MESSAGE =
  "Orders are temporarily unavailable because the marketplace order records are not initialized. Contact platform support."

export const VENDOR_ORDERS_RETRY_MESSAGE =
  "Could not load orders. Retrying every 5 seconds."

export const VENDOR_CONNECTION_ISSUE_MESSAGE =
  "Connection issue — showing last loaded orders"

export const VENDOR_FLEET_UNAVAILABLE_MESSAGE =
  "Delivery status is temporarily unavailable. Mark ready is paused."

export const MARK_READY_NOT_SYNCED_MESSAGE =
  "This order isn't synced for delivery yet."

export const MARK_READY_NOT_MARKABLE_MESSAGE =
  "This order can no longer be marked ready."

export const MARK_READY_FLEET_UNAVAILABLE_MESSAGE =
  "Delivery service is unavailable. Try again."

export const MARK_READY_GENERIC_ERROR_MESSAGE =
  "Could not mark order ready. Try again."

const DELIVERY_LABELS: Record<string, string> = {
  to_pick: "Awaiting pickup",
  picked: "Picked up",
  at_hub: "At hub",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  failed: "Failed",
}

/**
 * Stable composite key for a vendor order row. The backend link table has no
 * row `id`, so the UI keys off `shop_id` + `order_id`.
 */
export function orderKey(
  order: Pick<VendorOrder, "shop_id" | "order_id">
): string {
  return `${order.shop_id ?? ""}:${order.order_id ?? ""}`
}

/**
 * Return composite keys for orders not yet present in `seen`, preserving the
 * response order and deduplicating duplicates.
 */
export function detectNewOrderIds(
  orders: Array<Pick<VendorOrder, "shop_id" | "order_id">>,
  seen: ReadonlySet<string>
): string[] {
  const newKeys: string[] = []
  const pending = new Set<string>()
  for (const order of orders) {
    const key = orderKey(order)
    if (seen.has(key) || pending.has(key)) continue
    pending.add(key)
    newKeys.push(key)
  }
  return newKeys
}

export interface NewOrderTracker {
  observe(orders: VendorOrder[]): { baseline: boolean; newKeys: string[] }
  reset(): void
}

/**
 * Baseline/new-order tracker. The first successful observe establishes the
 * baseline without producing alerts. Later observes report only keys never
 * seen before; keys are retained in the seen set so an order that disappears
 * and reappears is not treated as new.
 */
export function createNewOrderTracker(): NewOrderTracker {
  let hasBaseline = false
  const seen = new Set<string>()

  return {
    observe(orders: VendorOrder[]) {
      const currentKeys = orders.map((order) => orderKey(order))
      if (!hasBaseline) {
        hasBaseline = true
        for (const key of currentKeys) seen.add(key)
        return { baseline: true, newKeys: [] }
      }

      const newKeys = detectNewOrderIds(orders, seen)
      for (const key of currentKeys) seen.add(key)
      return { baseline: false, newKeys }
    },
    reset() {
      hasBaseline = false
      seen.clear()
    },
  }
}

function toDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

/**
 * Sort newest first by `order.created_at`. Invalid/missing dates sort last and
 * ties break deterministically by composite order key.
 */
export function sortVendorOrders(orders: VendorOrder[]): VendorOrder[] {
  return orders
    .map((order, index) => ({
      order,
      index,
      timestamp: toDate(order.order?.created_at)?.getTime() ?? null,
    }))
    .sort((a, b) => {
      if (a.timestamp === null && b.timestamp === null) {
        return compareOrderKeys(a.order, b.order) || a.index - b.index
      }
      if (a.timestamp === null) return 1
      if (b.timestamp === null) return -1
      if (a.timestamp !== b.timestamp) return b.timestamp - a.timestamp
      return compareOrderKeys(a.order, b.order) || a.index - b.index
    })
    .map((entry) => entry.order)
}

function compareOrderKeys(a: VendorOrder, b: VendorOrder): number {
  const ka = orderKey(a)
  const kb = orderKey(b)
  if (ka < kb) return -1
  if (ka > kb) return 1
  return 0
}

/**
 * Customer city / province for display. Never accepts street/phone/name
 * fields. Same city and province are deduped; blank values render an em dash.
 */
export function formatCustomerArea(
  area: VendorCustomerArea | null | undefined
): string {
  const city = typeof area?.city === "string" ? area.city.trim() : ""
  const province =
    typeof area?.province === "string" ? area.province.trim() : ""

  if (!city && !province) return "—"
  if (city && province) {
    return city.toLowerCase() === province.toLowerCase()
      ? city
      : `${city}, ${province}`
  }
  return city || province
}

export const DEFAULT_ITEMS_SUMMARY_LIMIT = 2

/**
 * Compact `qty × product title (variant)` list for table cells, capped with
 * `+N more`. Falls back to the line title when `product_title` is absent.
 */
export function formatOrderItemsSummary(
  items: VendorOrderItem[] | null | undefined,
  maxItems: number = DEFAULT_ITEMS_SUMMARY_LIMIT
): string {
  const list = Array.isArray(items) ? items : []
  if (list.length === 0) return "—"

  const limit = Math.max(0, maxItems)
  const shown = list.slice(0, limit).map((item) => {
    const productTitle =
      typeof item.product_title === "string" ? item.product_title.trim() : ""
    const fallbackTitle =
      typeof item.title === "string" ? item.title.trim() : ""
    const title = productTitle || fallbackTitle || "Item"
    const variant =
      typeof item.variant_title === "string" ? item.variant_title.trim() : ""
    const quantity = item.quantity ?? 1
    const base = `${quantity} × ${title}`
    return variant ? `${base} (${variant})` : base
  })

  const remaining = list.length - shown.length
  // Edge case: maxItems 0 still reports the hidden count.
  if (shown.length === 0) return `+${remaining} more`
  return remaining > 0 ? `${shown.join(", ")} +${remaining} more` : shown.join(", ")
}

/**
 * A package is considered ready once the fleet backend has stamped `ready_at`.
 */
export function isOrderReady(
  order: Pick<VendorOrder, "fleet">
): boolean {
  const readyAt = order.fleet?.ready_at
  return typeof readyAt === "string" && readyAt.trim().length > 0
}

/**
 * Mark-ready eligibility: fleet lookup available, package synced, not already
 * ready, and still in the `to_pick` state.
 */
export function canMarkReady(
  order: Pick<VendorOrder, "fleet" | "order_id">,
  fleetUnavailable: boolean
): boolean {
  if (fleetUnavailable) return false
  if (!order.order_id || order.order_id.trim().length === 0) return false
  if (!order.fleet) return false
  if (isOrderReady(order)) return false
  return order.fleet.status === "to_pick"
}

/**
 * Human-readable delivery/ready state label. Never relies on color alone.
 */
export function getDeliveryLabel(
  order: Pick<VendorOrder, "fleet">,
  fleetUnavailable: boolean
): string {
  if (!order.fleet) return "Not synced"
  if (fleetUnavailable) return "Unavailable"
  if (isOrderReady(order)) return "Ready"

  const status = order.fleet.status
  if (typeof status !== "string" || status.trim().length === 0) {
    return "Unknown"
  }
  return DELIVERY_LABELS[status] ?? status
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/**
 * Deterministic local date-time label, e.g. `Jan 2, 2026, 02:05 PM`.
 * Invalid or missing values render an em dash.
 */
export function formatDateTime(
  value: string | Date | null | undefined
): string {
  const date = toDate(value)
  if (!date) return "—"
  const hours24 = date.getHours()
  const meridiem = hours24 >= 12 ? "PM" : "AM"
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}, ${pad2(hours12)}:${pad2(date.getMinutes())} ${meridiem}`
}

export function formatReadyTime(
  value: string | Date | null | undefined
): string {
  return formatDateTime(value)
}

export function formatAmount(
  value: number | string | null | undefined,
  currency?: string | null
): string {
  if (value === null || value === undefined || value === "") return "—"
  const amount = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(amount)) return "—"
  const currencyCode =
    typeof currency === "string" ? currency.trim().toUpperCase() : ""
  return currencyCode
    ? `${amount.toFixed(2)} ${currencyCode}`
    : amount.toFixed(2)
}

export function formatOrderTotal(
  order: Pick<VendorOrder, "order">
): string {
  return formatAmount(order.order.total, order.order.currency_code)
}

export function orderDisplayLabel(
  order: Pick<VendorOrder, "order" | "order_id">
): string {
  const displayId = order.order?.display_id
  if (
    displayId !== null &&
    displayId !== undefined &&
    String(displayId).trim().length > 0
  ) {
    return `#${String(displayId).trim()}`
  }
  const orderId = order.order?.id
  if (typeof orderId === "string" && orderId.trim().length > 0) {
    return `#${orderId.trim()}`
  }
  if (typeof order.order_id === "string" && order.order_id.trim().length > 0) {
    return `#${order.order_id.trim()}`
  }
  return "—"
}

export interface ExtractedVendorError {
  status: number | null
  code: string | null
  message: string | null
}

/**
 * Normalizes errors from the Medusa JS SDK (`FetchError` with `status` / `code`)
 * as well as axios/fetch-like error shapes (`response.data.error`). The SDK
 * reads `jsonError.code`, while our routes return `{ error: "..." }`, so the
 * extraction also matches status codes as a fallback.
 */
export function extractVendorError(error: unknown): ExtractedVendorError {
  if (error === null || error === undefined) {
    return { status: null, code: null, message: null }
  }
  if (typeof error === "string") {
    return { status: null, code: null, message: error }
  }
  if (typeof error !== "object") {
    return { status: null, code: null, message: null }
  }

  const e = error as Record<string, any>
  const responseStatus = e.response?.status
  const status =
    typeof e.status === "number"
      ? e.status
      : typeof responseStatus === "number"
        ? responseStatus
        : typeof e.statusCode === "number"
          ? e.statusCode
          : null

  const codeCandidates = [
    e.code,
    e.error,
    e.response?.data?.error,
    e.response?.data?.code,
    e.data?.error,
    e.data?.code,
  ]
  const codeValue = codeCandidates.find(
    (value) => typeof value === "string" && value.trim().length > 0
  )
  const code = typeof codeValue === "string" ? codeValue.trim() : null

  const messageCandidates = [
    e.message,
    e.response?.data?.message,
    e.data?.message,
  ]
  const messageValue = messageCandidates.find(
    (value) => typeof value === "string" && value.trim().length > 0
  )
  const message = typeof messageValue === "string" ? messageValue.trim() : null

  return { status, code, message }
}

export function getVendorOrdersErrorMessage(error: unknown): string {
  const { status, code } = extractVendorError(error)
  if (status === 401) return VENDOR_SESSION_EXPIRED_MESSAGE
  if (status === 503 || code === "shop_orders_unavailable") {
    return VENDOR_ORDERS_UNAVAILABLE_MESSAGE
  }
  return VENDOR_ORDERS_RETRY_MESSAGE
}

export function getMarkReadyErrorMessage(error: unknown): string {
  const { status, code } = extractVendorError(error)

  if (status === 401) return VENDOR_SESSION_EXPIRED_MESSAGE
  if (
    code === "order_not_found" ||
    code === "package_not_found" ||
    status === 404
  ) {
    return MARK_READY_NOT_SYNCED_MESSAGE
  }
  if (code === "package_not_markable" || status === 409) {
    return MARK_READY_NOT_MARKABLE_MESSAGE
  }
  if (
    code === "fleet_unavailable" ||
    (status !== null && status >= 500)
  ) {
    return MARK_READY_FLEET_UNAVAILABLE_MESSAGE
  }
  return MARK_READY_GENERIC_ERROR_MESSAGE
}
