import {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { syncOrderToFleet } from "../../../../../utils/fleet/sync-order"
import { postFleetSync } from "../../../../../utils/fleet/client"
import type { DropoffOverride, SyncOrderResult } from "../../../../../utils/fleet/types"

const DROPOFF_STRING_KEYS = ["name", "phone", "address", "area", "notes"] as const

export type ParsedFleetSyncBody =
  | { ok: true; dropoff?: DropoffOverride }
  | { ok: false }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function parseFleetSyncBody(body: unknown): ParsedFleetSyncBody {
  if (body === undefined) {
    return { ok: true }
  }
  if (!isPlainObject(body)) {
    return { ok: false }
  }

  const rawDropoff = body.dropoff
  if (rawDropoff === undefined) {
    return { ok: true }
  }
  if (!isPlainObject(rawDropoff)) {
    return { ok: false }
  }

  const dropoff: DropoffOverride = {}

  for (const key of DROPOFF_STRING_KEYS) {
    const value = rawDropoff[key]
    if (value === undefined) continue
    if (key === "notes") {
      // `DropoffOverride.notes` is nullable and `buildDropoff` clears notes.
      if (value === null) {
        dropoff.notes = null
        continue
      }
      if (typeof value !== "string") {
        return { ok: false }
      }
      dropoff.notes = value
      continue
    }
    if (typeof value !== "string") {
      return { ok: false }
    }
    dropoff[key] = value
  }

  if (rawDropoff.lat !== undefined) {
    const lat = rawDropoff.lat
    if (
      typeof lat !== "number" ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90
    ) {
      return { ok: false }
    }
    dropoff.lat = lat
  }

  if (rawDropoff.lng !== undefined) {
    const lng = rawDropoff.lng
    if (
      typeof lng !== "number" ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      return { ok: false }
    }
    dropoff.lng = lng
  }

  return { ok: true, dropoff }
}

export function mapFleetSyncResult(
  result: SyncOrderResult
): { status: number; body: Record<string, any> } {
  if (result.reason === "order_not_found") {
    return { status: 404, body: { error: "order_not_found" } }
  }

  if (result.status === "skipped") {
    if (result.reason === "missing_payload" || (result.missing && result.missing.length)) {
      return {
        status: 422,
        body: {
          error: "invalid_payload",
          missing: result.missing ?? [],
          links_created: result.links_created,
          links_skipped: result.links_skipped,
          links_failed: result.links_failed,
        },
      }
    }
    if (result.reason === "no_shop_groups") {
      return { status: 422, body: { error: "order_has_no_shop_groups" } }
    }
    return {
      status: 422,
      body: {
        error: "order_has_no_shop_groups",
        links_created: result.links_created,
        links_skipped: result.links_skipped,
        links_failed: result.links_failed,
      },
    }
  }

  if (result.status === "failed") {
    const detail = result.error?.detail ?? result.error?.message
    if (result.error?.status === 422) {
      return { status: 422, body: { error: "fleet_rejected", detail } }
    }
    return { status: 502, body: { error: "fleet_sync_failed", detail } }
  }

  return {
    status: 200,
    body: {
      status: result.status,
      fleet: result.fleet,
      links_created: result.links_created,
      links_skipped: result.links_skipped,
      links_failed: result.links_failed,
    },
  }
}

export interface FleetSyncRouteDeps {
  syncOrder?: typeof syncOrderToFleet
  post?: typeof postFleetSync
}

export async function handleFleetSync(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  deps: FleetSyncRouteDeps = {}
) {
  const parsed = parseFleetSyncBody(req.body)
  if (!parsed.ok) {
    res.status(400).json({ error: "invalid_body" })
    return
  }

  const orderId = req.params.id
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const link = req.scope.resolve(ContainerRegistrationKeys.LINK)
  const logger = req.scope.resolve("logger")
  const syncOrder = deps.syncOrder ?? syncOrderToFleet

  let result: SyncOrderResult
  try {
    result = await syncOrder({
      query,
      link,
      orderId,
      logger,
      dropoffOverride: parsed.dropoff,
      post: deps.post ?? postFleetSync,
    })
  } catch (error: any) {
    res.status(502).json({
      error: "fleet_sync_failed",
      detail: error?.message ?? "unexpected error",
    })
    return
  }

  const mapped = mapFleetSyncResult(result)
  // A replay returns the existing fleet order without re-applying the
  // dropoff override. Flag it so operators know the override was ignored.
  if (
    mapped.status === 200 &&
    result.status === "replayed" &&
    parsed.dropoff !== undefined
  ) {
    mapped.body = { ...mapped.body, override_ignored: true }
  }
  res.status(mapped.status).json(mapped.body)
}

export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse
) {
  return handleFleetSync(req, res)
}
