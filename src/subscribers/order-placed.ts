import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { syncOrderToFleet } from "../utils/fleet/sync-order"

export default async function orderPlacedHandler({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const logger = container.resolve("logger")
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const link = container.resolve(ContainerRegistrationKeys.LINK)

  logger.info(`Processing order.placed event for order: ${data.id}`)

  try {
    await syncOrderToFleet({
      query,
      link,
      orderId: data.id,
      logger,
    })
  } catch (error: any) {
    logger.error(
      `Failed to process order.placed for order ${data.id}: ${error?.message ?? "unknown error"}`
    )
    // Don't throw - subscriber completes gracefully
  }
}

export const config: SubscriberConfig = {
  event: "order.placed",
}
