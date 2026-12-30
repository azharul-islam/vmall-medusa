import { buildDropoff } from "./dropoff"
import { emptyFleetOrigin } from "./origins"
import type {
  DropoffOverride,
  FleetOrderPayload,
  FleetShopGroup,
  FleetOrigin,
  OrderShopGroup,
} from "./types"

function trimString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function firstNonEmpty(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== "string") continue
    const trimmed = value.trim()
    if (trimmed) return trimmed
  }
  return null
}

export interface BuildFleetOrderPayloadInput {
  order: any
  groups: OrderShopGroup[]
  originsByShopId: Record<string, FleetOrigin>
  dropoffOverride?: DropoffOverride
}

export interface BuildFleetOrderPayloadResult {
  payload: FleetOrderPayload | null
  missing: string[]
}

export function buildFleetOrderPayload({
  order,
  groups,
  originsByShopId,
  dropoffOverride,
}: BuildFleetOrderPayloadInput): BuildFleetOrderPayloadResult {
  const missing: string[] = []

  const orderId = typeof order?.id === "string" ? order.id : ""
  if (!orderId) missing.push("order_id")

  let displayId = ""
  if (order?.display_id !== null && order?.display_id !== undefined) {
    displayId = String(order.display_id).trim()
  }
  if (!displayId) missing.push("order_display_id")

  const rawCurrency =
    typeof order?.currency_code === "string" ? order.currency_code.trim() : ""
  const currencyCode = (rawCurrency || "qar").toLowerCase()
  if (!/^[a-z]{3}$/.test(currencyCode)) {
    missing.push("currency_code")
  }

  if (!groups || groups.length === 0 || groups.length > 26) {
    missing.push("shop_groups")
  }

  const shopGroups: FleetShopGroup[] = (groups || []).map((group) => {
    const shopId = group.shop?.id
    const origin =
      (shopId && originsByShopId?.[shopId]) || emptyFleetOrigin()
    return {
      shop_id: shopId,
      shop_name: trimString(group.shop?.name),
      origin,
      ready_at: null,
      items: (group.items || []).map((item) => ({
        product_id: item.product_id ?? null,
        variant_id: item.variant_id ?? null,
        title: firstNonEmpty(item.product_title, item.title) ?? "",
        variant_title: item.variant_title ?? null,
        sku: item.variant_sku ?? null,
        quantity: Number(item.quantity ?? 0),
        thumbnail: item.thumbnail ?? null,
      })),
    }
  })

  const { dropoff, missing: dropoffMissing } = buildDropoff(
    order,
    dropoffOverride
  )
  for (const field of dropoffMissing) {
    missing.push(`dropoff.${field}`)
  }

  if (missing.length || !dropoff) {
    return { payload: null, missing }
  }

  const payload: FleetOrderPayload = {
    order_id: orderId,
    order_display_id: displayId,
    currency_code: currencyCode,
    policy_name: null,
    shop_groups: shopGroups,
    dropoff,
  }

  return { payload, missing: [] }
}
