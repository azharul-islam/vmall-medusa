import { FleetSyncError, postFleetSync } from "./client"
import { resolveOrderShopGroups } from "./order-groups"
import { resolveShopOrigin } from "./origins"
import { buildFleetOrderPayload } from "./payload"
import type {
  DropoffOverride,
  FleetOrderPayload,
  FleetOrigin,
  GraphQuery,
  LinkLike,
  LoggerLike,
  SyncOrderResult,
} from "./types"

const MARKETPLACE_MODULE = "marketplace"
const ORDER_MODULE = "order"

export const ORDER_FIELDS = [
  "id",
  "display_id",
  "email",
  "currency_code",
  "status",
  "metadata",
  "created_at",
  "total",
  "shipping_address.*",
  "shipping_address.metadata",
  "items.id",
  "items.product_id",
  "items.variant_id",
  "items.title",
  "items.product_title",
  "items.variant_title",
  "items.variant_sku",
  "items.thumbnail",
  "items.unit_price",
  "items.quantity",
  "items.metadata",
]

export interface SyncOrderToFleetArgs {
  query: GraphQuery
  link?: LinkLike
  orderId: string
  logger?: LoggerLike
  post?: (payload: FleetOrderPayload) => Promise<any>
  dropoffOverride?: DropoffOverride
}

/**
 * Ensure `shop_order` payout links exist for every shop in the order and push
 * the fleet delivery payload to the `fleet-sync` Edge Function.
 *
 * Never throws for order-specific failures; callers get a structured result.
 */
export async function syncOrderToFleet(
  args: SyncOrderToFleetArgs
): Promise<SyncOrderResult> {
  const { query, link, orderId, logger, dropoffOverride } = args
  const post = args.post ?? postFleetSync

  let linksCreated = 0
  let linksSkipped = 0
  let linksFailed = 0
  let groupCount = 0

  try {
    const { data: orders } = await query.graph({
      entity: "order",
      fields: ORDER_FIELDS,
      filters: { id: orderId },
    })
    const order = orders?.[0]

    if (!order) {
      logger?.warn(`order_not_found order_id=${orderId}`)
      return {
        status: "skipped",
        order_id: orderId,
        shop_groups: 0,
        links_created: 0,
        links_skipped: 0,
        links_failed: 0,
        reason: "order_not_found",
      }
    }

    const resolvedOrderId: string = order.id ?? orderId
    const groups = await resolveOrderShopGroups(query, order, logger)
    groupCount = groups.length

    if (!groups.length) {
      logger?.warn(`order_has_no_shop_groups order_id=${resolvedOrderId}`)
      return {
        status: "skipped",
        order_id: resolvedOrderId,
        shop_groups: 0,
        links_created: 0,
        links_skipped: 0,
        links_failed: 0,
        reason: "no_shop_groups",
      }
    }

    // The link table may be absent in production (no
    // `marketplace_shop_order_order` table until migrations run) or the query
    // may fail transiently. Keep the whole link stage isolated so fleet
    // delivery still gets synced; operators see links_failed to retry links.
    try {
      const { data: existingLinks } = await query.graph({
        entity: "shop_order",
        fields: ["id", "shop_id"],
        filters: { order_id: resolvedOrderId },
      })
      const existingShopIds = new Set(
        (existingLinks || [])
          .map((row: any) => row?.shop_id)
          .filter((shopId: any): shopId is string => typeof shopId === "string")
      )

      for (const group of groups) {
        const shopId = group.shop.id

        if (existingShopIds.has(shopId)) {
          linksSkipped += 1
          logger?.info(
            `shop_order_link_skipped shop_id=${shopId} order_id=${resolvedOrderId}`
          )
          continue
        }

        try {
          const { data: shopRows } = await query.graph({
            entity: "shop",
            fields: ["commission_rate"],
            filters: { id: shopId },
          })
          const shop = shopRows?.[0]
          const commissionRate = shop?.commission_rate ?? 0.1
          const total = group.total
          const commissionAmount = total * commissionRate
          const payoutAmount = total - commissionAmount

          if (!link) {
            throw new Error("link service unavailable")
          }

          await link.create({
            [MARKETPLACE_MODULE]: {
              shop_id: shopId,
            },
            [ORDER_MODULE]: {
              order_id: resolvedOrderId,
            },
            data: {
              payout_status: "pending",
              payout_amount: payoutAmount,
              commission_amount: commissionAmount,
            },
          })
          linksCreated += 1
          logger?.info(
            `shop_order_link_created shop_id=${shopId} order_id=${resolvedOrderId}`
          )
        } catch (err: any) {
          linksFailed += 1
          logger?.error(
            `shop_order_link_failed shop_id=${shopId} order_id=${resolvedOrderId}: ${err?.message ?? "unknown error"}`
          )
        }
      }
    } catch (err: any) {
      linksFailed = Math.max(linksFailed, groups.length)
      logger?.error(
        `shop_order_links_unavailable order_id=${resolvedOrderId}: ${err?.message ?? "unknown error"}`
      )
    }

    const originsByShopId: Record<string, FleetOrigin> = {}
    for (const group of groups) {
      const shopId = group.shop.id
      try {
        originsByShopId[shopId] = await resolveShopOrigin(
          query,
          shopId,
          logger
        )
      } catch (err: any) {
        logger?.error(
          `fleet_origin_error order_id=${resolvedOrderId} shop_id=${shopId}: ${err?.message ?? "unknown error"}`
        )
        return {
          status: "failed",
          order_id: resolvedOrderId,
          shop_groups: groups.length,
          links_created: linksCreated,
          links_skipped: linksSkipped,
          links_failed: linksFailed,
          error: {
            message: err?.message ?? "origin query failed",
            status: null,
            code: "origin_error",
            retryable: false,
          },
        }
      }
    }

    const { payload, missing } = buildFleetOrderPayload({
      order,
      groups,
      originsByShopId,
      dropoffOverride,
    })

    if (!payload) {
      logger?.warn(
        `fleet_sync_skipped order_id=${resolvedOrderId} display_id=${order.display_id ?? ""} missing=${missing.join(",")}`
      )
      return {
        status: "skipped",
        order_id: resolvedOrderId,
        shop_groups: groups.length,
        links_created: linksCreated,
        links_skipped: linksSkipped,
        links_failed: linksFailed,
        missing,
        reason: "missing_payload",
      }
    }

    try {
      const fleet = await post(payload)
      const isReplayed =
        fleet?.replayed === true || fleet?.created === false
      const status = isReplayed ? "replayed" : "synced"
      logger?.info(
        `fleet_sync_ok order_id=${resolvedOrderId} status=${status} shop_groups=${groups.length}`
      )
      return {
        status,
        order_id: resolvedOrderId,
        shop_groups: groups.length,
        links_created: linksCreated,
        links_skipped: linksSkipped,
        links_failed: linksFailed,
        fleet,
      }
    } catch (err: any) {
      const fleetErr = err instanceof FleetSyncError ? err : null
      const status: number | null = fleetErr?.status ?? null
      const code: string = fleetErr?.code ?? "fleet_sync_error"
      const retryable: boolean = fleetErr?.retryable ?? false
      logger?.error(
        `fleet_sync_failed order_id=${resolvedOrderId} status=${status ?? "none"} code=${code} retryable=${retryable}`
      )
      return {
        status: "failed",
        order_id: resolvedOrderId,
        shop_groups: groups.length,
        links_created: linksCreated,
        links_skipped: linksSkipped,
        links_failed: linksFailed,
        error: {
          message: err?.message ?? "fleet sync failed",
          status,
          code,
          retryable,
          detail: fleetErr?.detail,
        },
      }
    }
  } catch (err: any) {
    logger?.error(
      `fleet_sync_error order_id=${orderId}: ${err?.message ?? "unknown error"}`
    )
    return {
      status: "failed",
      order_id: orderId,
      shop_groups: groupCount,
      links_created: linksCreated,
      links_skipped: linksSkipped,
      links_failed: linksFailed,
      error: {
        message: err?.message ?? "unexpected error",
        status: null,
        code: "unexpected_error",
        retryable: false,
      },
    }
  }
}
