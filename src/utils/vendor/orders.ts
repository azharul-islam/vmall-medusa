import { fetchVendorPackages, type VendorPackage } from "../fleet/vendor-client"
import type { GraphQuery, LoggerLike } from "../fleet/types"
import type {
  VendorCustomerArea,
  VendorFleetStatus,
  VendorOrderDto,
  VendorOrderItemDto,
  VendorOrdersResponse,
  VendorShopOrderGraphRow,
} from "./types"

export const VENDOR_ORDER_FIELDS: string[] = [
  "shop_id",
  "order_id",
  "payout_status",
  "payout_amount",
  "commission_amount",
  "order.id",
  "order.display_id",
  "order.total",
  "order.currency_code",
  "order.status",
  "order.created_at",
  "order.items.id",
  "order.items.product_id",
  "order.items.title",
  "order.items.product_title",
  "order.items.variant_title",
  "order.items.variant_sku",
  "order.items.quantity",
  "order.items.thumbnail",
  "order.items.unit_price",
  "order.shipping_address.city",
  "order.shipping_address.province",
]

export const FLEET_LOOKUP_CHUNK_SIZE = 100
export const MAX_SHOP_ID_LENGTH = 128
export const PRODUCT_OWNER_CACHE_TTL_MS = 60_000
export const PRODUCT_OWNER_CACHE_MAX_ENTRIES = 500

const SHOP_ORDER_TABLE = "marketplace_shop_order_order"

/**
 * Normalize and validate a shop id. Returns null when the value is missing,
 * blank, not a string, or longer than 128 characters.
 */
export function normalizeShopId(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_SHOP_ID_LENGTH) {
    return null
  }
  return trimmed
}

function safeErrorCode(error: any): string {
  return typeof error?.code === "string" && error.code
    ? error.code
    : "unexpected_error"
}

/**
 * Detect the missing `marketplace_shop_order_order` link table across common
 * Medusa/Postgres error shapes. Requires evidence that this specific relation
 * is missing: the table name must appear alongside a "does not exist"/
 * "undefined" wording. A bare SQLSTATE 42P01 for some other relation is not
 * treated as this condition.
 */
export function isMissingShopOrderTableError(error: unknown): boolean {
  if (!error) return false

  const parts: string[] = []
  const seen = new Set<object>()

  const visit = (value: any, depth: number) => {
    if (!value || typeof value !== "object" || depth > 4 || seen.has(value)) {
      return
    }
    seen.add(value)
    for (const key of ["message", "detail", "hint"]) {
      if (typeof value[key] === "string") parts.push(value[key])
    }
    visit(value.cause, depth + 1)
    visit(value.driverError, depth + 1)
    visit(value.originalError, depth + 1)
  }

  visit(error, 0)
  const text = parts.join(" ")
  return (
    text.toLowerCase().includes(SHOP_ORDER_TABLE) &&
    /does not exist|undefined/i.test(text)
  )
}

function normalizeAreaPart(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Customer area for display: trimmed city/province only. Returns null when
 * both are absent/blank. Never reads street/address fields.
 */
export function mapVendorCustomerArea(
  shippingAddress: unknown
): VendorCustomerArea | null {
  if (
    !shippingAddress ||
    typeof shippingAddress !== "object" ||
    Array.isArray(shippingAddress)
  ) {
    return null
  }
  const address = shippingAddress as Record<string, unknown>
  const city = normalizeAreaPart(address.city)
  const province = normalizeAreaPart(address.province)
  if (city === null && province === null) return null
  return { city, province }
}

export function mapVendorOrderItem(item: any): VendorOrderItemDto {
  return {
    id: item?.id ?? null,
    title: item?.title ?? null,
    product_title: item?.product_title ?? null,
    variant_title: item?.variant_title ?? null,
    variant_sku: item?.variant_sku ?? null,
    quantity: item?.quantity ?? null,
    thumbnail: item?.thumbnail ?? null,
    unit_price: item?.unit_price ?? null,
  }
}

function itemProductId(item: any): string | null {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null
  const productId = item.product_id
  if (typeof productId !== "string" || productId.trim().length === 0) {
    return null
  }
  return productId
}

function lineTotal(item: any): number {
  const total =
    Number(item?.unit_price ?? 0) * Number(item?.quantity ?? 0)
  return Number.isFinite(total) ? total : 0
}

/**
 * Explicit allowlist projection: strips link ids, customer email/name/phone,
 * street addresses, coordinates, metadata and billing fields even if the
 * underlying query row contains them.
 *
 * `itemFilter` optionally scopes items (e.g. to the authenticated vendor's
 * shop). `order.total` is always recomputed as the subtotal of the included
 * items rather than trusting the whole-order total.
 */
export function mapVendorOrderRow(
  row: any,
  itemFilter?: (item: any) => boolean
): VendorOrderDto {
  const safeRow = (row ?? {}) as VendorShopOrderGraphRow & Record<string, any>
  const order =
    safeRow.order && typeof safeRow.order === "object" ? safeRow.order : {}
  const rawItems = Array.isArray((order as any).items)
    ? ((order as any).items as unknown[])
    : []
  const includedItems = rawItems
    .filter(
      (item: unknown) =>
        typeof item === "object" && item !== null && !Array.isArray(item)
    )
    .filter((item: any) => (itemFilter ? itemFilter(item) : true))
  const items = includedItems.map((item: any) => mapVendorOrderItem(item))
  const total = includedItems.reduce<number>(
    (sum, item: any) => sum + lineTotal(item),
    0
  )

  return {
    shop_id: (safeRow as any).shop_id ?? null,
    order_id: (safeRow as any).order_id ?? null,
    payout_status: (safeRow as any).payout_status ?? null,
    payout_amount: (safeRow as any).payout_amount ?? null,
    commission_amount: (safeRow as any).commission_amount ?? null,
    order: {
      id: (order as any).id ?? null,
      display_id: (order as any).display_id ?? null,
      total,
      currency_code: (order as any).currency_code ?? null,
      status: (order as any).status ?? null,
      created_at: (order as any).created_at ?? null,
      items,
      customer_area: mapVendorCustomerArea((order as any).shipping_address),
    },
    fleet: null,
  }
}

interface ProductOwnerCacheEntry {
  shopId: string | null
  expiresAt: number
}

const productOwnerCache = new Map<string, ProductOwnerCacheEntry>()

/** Clear the in-process product→owner-shop cache (used by tests). */
export function resetVendorProductOwnerCache(): void {
  productOwnerCache.clear()
}

function cacheProductOwner(
  productId: string,
  shopId: string | null,
  nowMs: number
): void {
  if (productOwnerCache.has(productId)) {
    productOwnerCache.delete(productId)
  }
  while (productOwnerCache.size >= PRODUCT_OWNER_CACHE_MAX_ENTRIES) {
    const oldest = productOwnerCache.keys().next().value
    if (oldest === undefined) break
    productOwnerCache.delete(oldest)
  }
  productOwnerCache.set(productId, {
    shopId,
    expiresAt: nowMs + PRODUCT_OWNER_CACHE_TTL_MS,
  })
}

/**
 * Resolve the owner shop id for a product via `shop_product` (`is_owner:
 * true`, first owner link). Results (including "no owner") are cached in
 * process for `PRODUCT_OWNER_CACHE_TTL_MS`; query failures are not cached and
 * propagate to the caller so it can fail closed per item.
 */
async function resolveProductOwnerShop(
  query: GraphQuery,
  productId: string,
  nowMs: number
): Promise<string | null> {
  const cached = productOwnerCache.get(productId)
  if (cached && cached.expiresAt > nowMs) {
    return cached.shopId
  }
  if (cached) productOwnerCache.delete(productId)

  const result = await query.graph({
    entity: "shop_product",
    fields: ["product_id", "shop_id"],
    filters: { product_id: productId, is_owner: true },
  })
  const rows = Array.isArray(result?.data) ? result.data : []
  let ownerShopId: string | null = null
  for (const row of rows) {
    if (!row || typeof row !== "object") continue
    const candidate = (row as any).shop_id
    ownerShopId =
      typeof candidate === "string" && candidate.trim().length > 0
        ? candidate
        : null
    break
  }
  cacheProductOwner(productId, ownerShopId, nowMs)
  return ownerShopId
}

export function uniqueVendorOrderIds(orders: VendorOrderDto[]): string[] {
  const seen = new Set<string>()
  const ids: string[] = []
  for (const order of orders) {
    const id = order.order_id
    if (typeof id !== "string" || id.length === 0) continue
    if (seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}

export function chunkOrderIds(
  orderIds: string[],
  size: number = FLEET_LOOKUP_CHUNK_SIZE
): string[][] {
  if (size <= 0) return []
  const chunks: string[][] = []
  for (let index = 0; index < orderIds.length; index += size) {
    chunks.push(orderIds.slice(index, index + size))
  }
  return chunks
}

/**
 * Merge package rows by order_id, discarding packages for other shops or
 * malformed entries. Later rows win on duplicate order_id.
 */
export function buildVendorPackageMap(
  packages: VendorPackage[],
  shopId: string
): Map<string, VendorPackage> {
  const map = new Map<string, VendorPackage>()
  for (const pkg of packages) {
    if (!pkg || typeof pkg !== "object") continue
    if (pkg.shop_id !== shopId) continue
    if (typeof pkg.order_id !== "string" || pkg.order_id.length === 0) continue
    map.set(pkg.order_id, pkg)
  }
  return map
}

export function mapVendorFleetStatus(
  pkg: VendorPackage | null | undefined
): VendorFleetStatus | null {
  if (!pkg) return null
  return {
    code: pkg.code ?? null,
    status: pkg.status ?? null,
    ready_at: pkg.ready_at ?? null,
    eta_at: pkg.eta_at ?? null,
  }
}

function toTimestamp(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime()
    return Number.isFinite(time) ? time : null
  }
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (!trimmed) return null
  const time = Date.parse(trimmed)
  return Number.isFinite(time) ? time : null
}

/**
 * Newest first by `order.created_at` (missing/invalid last), tie-break on
 * `order_id` ascending.
 */
export function sortVendorOrders(orders: VendorOrderDto[]): VendorOrderDto[] {
  return orders.slice().sort((a, b) => {
    const ta = toTimestamp(a.order?.created_at)
    const tb = toTimestamp(b.order?.created_at)
    if (ta === null && tb !== null) return 1
    if (tb === null && ta !== null) return -1
    if (ta !== null && tb !== null && ta !== tb) return tb - ta

    const ia = String(a.order_id ?? "")
    const ib = String(b.order_id ?? "")
    if (ia < ib) return -1
    if (ia > ib) return 1
    return 0
  })
}

export interface ListVendorOrdersDeps {
  fetchPackages?: (input: {
    shopId: string
    orderIds: string[]
  }) => Promise<{ packages: VendorPackage[] }>
  now?: () => number
}

export async function handleListVendorOrders(
  args: { shopId: string; query: GraphQuery; logger?: LoggerLike },
  deps: ListVendorOrdersDeps = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { query, logger } = args
  // Missing/invalid shop context maps to 403 { error: "shop_not_found" }.
  const shopId = normalizeShopId(args.shopId)
  if (!shopId) {
    return { status: 403, body: { error: "shop_not_found" } }
  }
  const fetchPackages = deps.fetchPackages ?? fetchVendorPackages
  const now = deps.now ?? Date.now

  let rawRows: unknown[] = []
  try {
    const result = await query.graph({
      entity: "shop_order",
      fields: VENDOR_ORDER_FIELDS,
      filters: { shop_id: shopId },
    })
    rawRows = Array.isArray(result?.data) ? result.data : []
  } catch (error: any) {
    if (isMissingShopOrderTableError(error)) {
      logger?.warn("vendor_orders_link_table_missing")
      return { status: 503, body: { error: "shop_orders_unavailable" } }
    }
    logger?.error(
      `vendor_orders_query_failed status=${typeof error?.status === "number" ? error.status : "none"} code=${safeErrorCode(error)}`
    )
    return { status: 500, body: { error: "vendor_orders_failed" } }
  }

  // Defense-in-depth post-filter: never trust returned rows for other shops.
  const scopedRows = rawRows.filter(
    (row): row is Record<string, any> =>
      row !== null &&
      typeof row === "object" &&
      (row as any).shop_id === shopId
  )

  if (scopedRows.length === 0) {
    return {
      status: 200,
      body: { orders: [], fleet_unavailable: false },
    }
  }

  // Resolve product → owner shop for every distinct product across the
  // vendor's orders before projecting items.
  const nowMs = now()
  const productIds = new Set<string>()
  for (const row of scopedRows) {
    const items = Array.isArray(row?.order?.items) ? row.order.items : []
    for (const item of items) {
      const productId = itemProductId(item)
      if (productId) productIds.add(productId)
    }
  }

  const ownerByProduct = new Map<string, string | null>()
  const failedProducts = new Set<string>()
  for (const productId of productIds) {
    try {
      ownerByProduct.set(
        productId,
        await resolveProductOwnerShop(query, productId, nowMs)
      )
    } catch {
      failedProducts.add(productId)
    }
  }

  const orders = scopedRows.map((row) => {
    let failedItems = 0
    const dto = mapVendorOrderRow(row, (item: any) => {
      const productId = itemProductId(item)
      if (!productId) return false
      if (failedProducts.has(productId)) {
        failedItems += 1
        return false
      }
      return ownerByProduct.get(productId) === shopId
    })
    if (failedItems > 0) {
      logger?.warn(
        `vendor_item_ownership_failed order_id=${typeof dto.order_id === "string" ? dto.order_id : "unknown"} failed_items=${failedItems}`
      )
    }
    return dto
  })

  if (orders.length === 0) {
    return {
      status: 200,
      body: { orders: [], fleet_unavailable: false },
    }
  }

  const orderIds = uniqueVendorOrderIds(orders)
  let fleetUnavailable = false
  const packageByOrderId = new Map<string, VendorPackage>()

  if (orderIds.length > 0) {
    const chunks = chunkOrderIds(orderIds)
    const settled = await Promise.allSettled(
      chunks.map((chunk) => fetchPackages({ shopId, orderIds: chunk }))
    )

    settled.forEach((outcome, index) => {
      if (outcome.status === "fulfilled") {
        const packages = Array.isArray(outcome.value?.packages)
          ? outcome.value.packages
          : []
        const merged = buildVendorPackageMap(packages, shopId)
        for (const [orderId, pkg] of merged) {
          packageByOrderId.set(orderId, pkg)
        }
        return
      }

      fleetUnavailable = true
      const reason = outcome.reason as any
      const status =
        typeof reason?.status === "number" ? reason.status : null
      const code = safeErrorCode(reason)
      logger?.warn(
        `vendor_fleet_status_failed batch=${index + 1}/${chunks.length} status=${status ?? "none"} code=${code}`
      )
    })
  }

  const withFleet: VendorOrderDto[] = orders.map((order) => ({
    ...order,
    fleet: mapVendorFleetStatus(
      typeof order.order_id === "string"
        ? packageByOrderId.get(order.order_id)
        : undefined
    ),
  }))

  const sorted = sortVendorOrders(withFleet)
  const response: VendorOrdersResponse = {
    orders: sorted,
    fleet_unavailable: fleetUnavailable,
  }

  return {
    status: 200,
    body: response as unknown as Record<string, unknown>,
  }
}
