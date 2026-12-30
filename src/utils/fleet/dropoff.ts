import { toFiniteNumber } from "./origins"
import type { DropoffOverride, FleetDropoff } from "./types"

function trimString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

const QA_PHONE_RE = /^\+974[0-9]{8}$/
const E164_PHONE_RE = /^\+[1-9][0-9]{7,14}$/

/**
 * Normalize a phone number to E.164 before validation.
 *
 * The fleet RPC's `fleet_normalize_phone` only strips non-digits, so a bare
 * local number would be given a `+` but no country code and a short
 * international number would pass through unchanged. We normalize here so
 * only well-formed numbers reach the RPC:
 * - strip spaces, hyphens, parentheses and dots
 * - `00...` becomes `+...`
 * - a bare 8-digit QA number becomes `+974...`
 * - anything else must already start with `+`
 *
 * Returns null when the value cannot be normalized/validated.
 */
export function normalizePhone(
  raw: unknown,
  countryCode: string
): string | null {
  if (typeof raw !== "string") return null
  let value = raw.trim().replace(/[\s\-().]/g, "")
  if (!value) return null

  if (value.startsWith("00")) {
    value = `+${value.slice(2)}`
  } else if (!value.startsWith("+")) {
    if (countryCode === "qa" && /^[0-9]{8}$/.test(value)) {
      value = `+974${value}`
    } else {
      return null
    }
  }

  const pattern = countryCode === "qa" ? QA_PHONE_RE : E164_PHONE_RE
  return pattern.test(value) ? value : null
}

function validLat(value: unknown): number | null {
  const n = toFiniteNumber(value)
  if (n === null || n < -90 || n > 90) return null
  return n
}

function validLng(value: unknown): number | null {
  const n = toFiniteNumber(value)
  if (n === null || n < -180 || n > 180) return null
  return n
}

function metadataOf(value: unknown): Record<string, any> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {}
}

export interface BuildDropoffResult {
  dropoff: FleetDropoff | null
  missing: string[]
}

export function buildDropoff(
  order: any,
  override?: DropoffOverride
): BuildDropoffResult {
  const shipping = order?.shipping_address || {}
  const metadata = metadataOf(shipping.metadata)
  const countryCode = trimString(shipping.country_code).toLowerCase()

  const nameParts = [trimString(shipping.first_name), trimString(shipping.last_name)]
    .filter((part) => part.length > 0)
  const nameFromAddress = nameParts.join(" ")
  const email = trimString(order?.email)
  let name = nameFromAddress || email
  let phone = normalizePhone(shipping.phone, countryCode) ?? ""
  const addressParts = [
    trimString(shipping.address_1),
    trimString(shipping.address_2),
  ].filter((part) => part.length > 0)
  let address = addressParts.join(", ")
  let area = trimString(shipping.city) || trimString(shipping.province)
  let notes: string | null = null
  if (typeof metadata.notes === "string") {
    const trimmed = metadata.notes.trim()
    notes = trimmed ? trimmed : null
  }
  let lat: number | null = validLat(metadata.latitude)
  let lng: number | null = validLng(metadata.longitude)

  if (override) {
    if (typeof override.name === "string") name = override.name.trim()
    if (typeof override.phone === "string") {
      phone = normalizePhone(override.phone, countryCode) ?? ""
    }
    if (typeof override.address === "string") address = override.address.trim()
    if (typeof override.area === "string") area = override.area.trim()
    if (typeof override.notes === "string") {
      const trimmed = override.notes.trim()
      notes = trimmed ? trimmed : null
    } else if (override.notes === null) {
      notes = null
    }
    if (override.lat !== undefined) {
      const nextLat = validLat(override.lat)
      if (nextLat !== null) lat = nextLat
    }
    if (override.lng !== undefined) {
      const nextLng = validLng(override.lng)
      if (nextLng !== null) lng = nextLng
    }
  }

  const missing: string[] = []
  if (!name) missing.push("name")
  if (!phone) missing.push("phone")
  if (!address) missing.push("address")
  if (!area) missing.push("area")
  if (lat === null) missing.push("lat")
  if (lng === null) missing.push("lng")

  if (missing.length) {
    return { dropoff: null, missing }
  }

  return {
    dropoff: {
      name,
      phone,
      address,
      area,
      notes,
      lat,
      lng,
    },
    missing,
  }
}
