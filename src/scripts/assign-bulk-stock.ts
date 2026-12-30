import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createInventoryLevelsWorkflow } from "@medusajs/medusa/core-flows"

export default async function assignBulkStock({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  logger.info("Finding Doha Warehouse...")
  const { data: locations } = await query.graph({
    entity: "stock_location",
    fields: ["id", "name"],
  })
  const dohaWarehouse = locations.find(
    (l: { name: string }) => l.name === "Doha Warehouse"
  )
  if (!dohaWarehouse) {
    logger.error(`Doha Warehouse not found. Available locations: ${locations.map((l: { name: string }) => l.name).join(", ")}`)
    return
  }
  logger.info(`Found Doha Warehouse: ${dohaWarehouse.id}`)

  logger.info("Fetching all inventory items...")
  const { data: inventoryItems } = await query.graph({
    entity: "inventory_item",
    fields: [
      "id",
      "sku",
      "location_levels.id",
      "location_levels.location_id",
      "location_levels.stocked_quantity",
    ],
  })

  type InventoryItemWithLevels = {
    id: string
    sku: string | null
    location_levels: Array<{
      id: string
      location_id: string
      stocked_quantity: number
    } | null> | null
  }
  const itemsWithoutStock = (inventoryItems as InventoryItemWithLevels[]).filter(
    (item) =>
      !item.location_levels ||
      item.location_levels.length === 0 ||
      item.location_levels.every((ll) => !ll || ll.stocked_quantity === 0)
  )

  logger.info(
    `Found ${itemsWithoutStock.length} inventory items without stock (out of ${inventoryItems.length} total)`
  )

  if (itemsWithoutStock.length === 0) {
    logger.info("No items need stock assignment. Done!")
    return
  }

  const inventoryLevels = itemsWithoutStock.map((item) => ({
    location_id: dohaWarehouse.id,
    stocked_quantity: 100,
    inventory_item_id: item.id,
  }))

  logger.info(`Creating ${inventoryLevels.length} inventory levels...`)
  await createInventoryLevelsWorkflow(container).run({
    input: {
      inventory_levels: inventoryLevels,
    },
  })

  logger.info("Done! All items now have stock at Doha Warehouse.")
}
