import type { FleetOrigin, GraphQuery, LoggerLike } from "./types"

export function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null
  }
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function validCoords(
  latRaw: unknown,
  lngRaw: unknown
): { lat: number; lng: number } | null {
  const lat = toFiniteNumber(latRaw)
  const lng = toFiniteNumber(lngRaw)
  if (lat === null || lng === null) return null
  if (lat < -90 || lat > 90) return null
  if (lng < -180 || lng > 180) return null
  return { lat, lng }
}

function trimOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function firstNonEmpty(...values: unknown[]): string | null {
  for (const value of values) {
    const trimmed = trimOrNull(value)
    if (trimmed) return trimmed
  }
  return null
}

function compareIdAsc(a: any, b: any): number {
  const aId = typeof a?.id === "string" ? a.id : String(a?.id ?? "")
  const bId = typeof b?.id === "string" ? b.id : String(b?.id ?? "")
  if (aId < bId) return -1
  if (aId > bId) return 1
  return 0
}

function compareCreatedAtAscMissingLast(a: any, b: any): number {
  const aTime = Date.parse(a?.created_at)
  const bTime = Date.parse(b?.created_at)
  const aValid = Number.isFinite(aTime)
  const bValid = Number.isFinite(bTime)
  if (aValid && bValid) return aTime - bTime
  if (aValid && !bValid) return -1
  if (!aValid && bValid) return 1
  return 0
}

function metadataOf(value: unknown): Record<string, any> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {}
}

export function emptyFleetOrigin(): FleetOrigin {
  return {
    source: "none",
    mall_id: null,
    mall_name: null,
    floor: null,
    unit_number: null,
    address: null,
    lat: null,
    lng: null,
  }
}

function pickMallOrigin(links: any[]): FleetOrigin | null {
  const candidates = (links || []).filter(
    (row) =>
      row &&
      row.status === "active" &&
      row.mall &&
      row.mall.status === "active"
  )

  candidates.sort((a, b) => {
    const aAnchor = a.is_anchor === true ? 1 : 0
    const bAnchor = b.is_anchor === true ? 1 : 0
    if (aAnchor !== bAnchor) return bAnchor - aAnchor
    const created = compareCreatedAtAscMissingLast(a, b)
    if (created !== 0) return created
    return compareIdAsc(a, b)
  })

  for (const row of candidates) {
    const coords = validCoords(row.mall?.latitude, row.mall?.longitude)
    if (!coords) continue
    return {
      source: "mall_shop",
      mall_id: row.mall?.id ?? null,
      mall_name: trimOrNull(row.mall?.name),
      floor: trimOrNull(row.floor),
      unit_number: trimOrNull(row.unit_number),
      address: trimOrNull(row.mall?.address),
      lat: coords.lat,
      lng: coords.lng,
    }
  }

  return null
}

function pickStockLocationOrigin(links: any[]): FleetOrigin | null {
  const candidates = (links || []).filter(
    (row) => row && row.stock_location
  )

  candidates.sort((a, b) => {
    const aDefault = a.is_default === true ? 1 : 0
    const bDefault = b.is_default === true ? 1 : 0
    if (aDefault !== bDefault) return bDefault - aDefault
    const created = compareCreatedAtAscMissingLast(a, b)
    if (created !== 0) return created
    return compareIdAsc(a, b)
  })

  for (const row of candidates) {
    const stockLocation = row.stock_location
    const address = stockLocation?.address
    const parts = [
      address?.address_1,
      address?.address_2,
      address?.city,
      address?.province,
      address?.postal_code,
      address?.country_code,
    ]
      .map(trimOrNull)
      .filter((part): part is string => !!part)

    const joined = parts.length ? parts.join(", ") : null
    const fallbackAddress = firstNonEmpty(
      row.display_name,
      stockLocation?.name
    )

    const addressMeta = metadataOf(address?.metadata)
    const stockMeta = metadataOf(stockLocation?.metadata)
    const coords =
      validCoords(addressMeta.latitude, addressMeta.longitude) ||
      validCoords(stockMeta.latitude, stockMeta.longitude) ||
      null

    return {
      source: "stock_location",
      mall_id: null,
      mall_name: null,
      floor: null,
      unit_number: null,
      address: joined ?? fallbackAddress,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
    }
  }

  return null
}

/**
 * Resolve the fleet pickup origin for a shop: active mall placement first,
 * falling back to the shop's stock location, then "none".
 */
export async function resolveShopOrigin(
  query: GraphQuery,
  shopId: string,
  logger?: LoggerLike
): Promise<FleetOrigin> {
  const { data: mallLinks } = await query.graph({
    entity: "mall_shop",
    fields: [
      "id",
      "shop_id",
      "mall_id",
      "floor",
      "unit_number",
      "is_anchor",
      "status",
      "created_at",
      "mall.id",
      "mall.name",
      "mall.address",
      "mall.latitude",
      "mall.longitude",
      "mall.status",
    ],
    filters: { shop_id: shopId },
  })

  const mallOrigin = pickMallOrigin(mallLinks || [])
  if (mallOrigin) return mallOrigin

  const { data: stockLinks } = await query.graph({
    entity: "shop_stock_location",
    fields: [
      "id",
      "shop_id",
      "stock_location_id",
      "is_default",
      "display_name",
      "created_at",
      "stock_location.*",
      "stock_location.address.*",
    ],
    filters: { shop_id: shopId },
  })

  const stockOrigin = pickStockLocationOrigin(stockLinks || [])
  if (stockOrigin) return stockOrigin

  if (logger) {
    logger.warn(`fleet_origin_missing shop_id=${shopId}`)
  }
  return emptyFleetOrigin()
}
