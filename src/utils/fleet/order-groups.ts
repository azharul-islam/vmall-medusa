import type { GraphQuery, LoggerLike, OrderShopGroup, OrderShopInfo } from "./types"

/**
 * Group order items by their owner shop, preserving first-seen shop order and
 * item order. Mirrors the inline grouping previously living in the
 * `order.placed` subscriber.
 */
export async function resolveOrderShopGroups(
  query: GraphQuery,
  order: any,
  logger?: LoggerLike
): Promise<OrderShopGroup[]> {
  const groupsByShopId = new Map<
    string,
    { shop: OrderShopInfo; items: any[]; total: number }
  >()
  const productShopCache = new Map<
    string,
    { shop: OrderShopInfo | null; warn?: string }
  >()

  for (const item of order?.items || []) {
    if (!item) continue
    const productId = item.product_id
    if (!productId) continue

    let cached = productShopCache.get(productId)
    if (!cached) {
      const { data: productLinks } = await query.graph({
        entity: "shop_product",
        fields: ["*", "shop.*"],
        filters: {
          product_id: productId,
          is_owner: true,
        },
      })

      if (!productLinks || !productLinks.length) {
        cached = { shop: null, warn: `No shop owner found for product ${productId}` }
      } else {
        const shop = productLinks[0].shop
        if (!shop) {
          cached = { shop: null, warn: `Shop not found for product ${productId}` }
        } else {
          cached = {
            shop: {
              id: shop.id,
              name: shop.name ?? null,
              commission_rate: shop.commission_rate ?? null,
            },
          }
        }
      }
      productShopCache.set(productId, cached)
      if (cached.warn && logger) {
        logger.warn(cached.warn)
      }
    }

    if (!cached.shop) continue

    const shop = cached.shop
    let group = groupsByShopId.get(shop.id)
    if (!group) {
      group = { shop, items: [], total: 0 }
      groupsByShopId.set(shop.id, group)
    }

    group.items.push(item)
    group.total +=
      Number(item.unit_price ?? 0) * Number(item.quantity ?? 0)
  }

  return Array.from(groupsByShopId.values())
}
