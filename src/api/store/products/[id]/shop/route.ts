import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

export async function GET(
  req: MedusaRequest,
  res: MedusaResponse
) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { id } = req.params

  const { data: links } = await query.graph({
    entity: "shop_product",
    fields: ["shop_id", "is_owner", "status", "commission_rate"],
    filters: {
      product_id: id,
      status: "active",
    },
  })

  if (!links.length) {
    res.json({ shop: null })
    return
  }

  // A product should have one active shop link. If legacy data has more than
  // one, prefer the owner link and fall back to a stable shop_id order so the
  // storefront never flips sellers between requests.
  const link = [...links].sort((a, b) => {
    const ownerDelta = Number(Boolean(b.is_owner)) - Number(Boolean(a.is_owner))
    return ownerDelta || String(a.shop_id).localeCompare(String(b.shop_id))
  })[0]

  const { data: shopData } = await query.graph({
    entity: "shop",
    fields: ["id", "name", "handle", "logo", "banner", "description", "status"],
    filters: {
      id: link.shop_id,
      status: "active",
    },
  })

  const shop = shopData[0] ?? null
  if (!shop) {
    res.json({ shop: null })
    return
  }

  res.json({
    shop,
    link: {
      is_owner: link.is_owner,
      status: link.status,
      commission_rate: link.commission_rate,
    },
  })
}
