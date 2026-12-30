import {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { MARKETPLACE_MODULE } from "../../../../../../modules/marketplace"
import { handleMarkOrderReady } from "../../../../../../utils/vendor/ready"

export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse
) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const logger = req.scope.resolve("logger")
  const marketplaceService = req.scope.resolve(MARKETPLACE_MODULE)

  const shopAdmin = await marketplaceService.retrieveShopAdmin(
    req.auth_context.actor_id
  )
  const shopId = shopAdmin.shop?.id ?? shopAdmin.shop_id

  const result = await handleMarkOrderReady({
    shopId,
    orderId: req.params.id,
    query,
    logger,
  })

  res.status(result.status).json(result.body)
}
