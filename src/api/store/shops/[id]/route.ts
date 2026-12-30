import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"

export async function GET(
  req: MedusaRequest,
  res: MedusaResponse
) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { id } = req.params

  const { data: shop } = await query.graph({
    entity: "shop",
    ...req.queryConfig,
    filters: { id },
  }, {
    throwIfKeyNotFound: true,
  })

  res.json({ shop: shop[0] })
}
