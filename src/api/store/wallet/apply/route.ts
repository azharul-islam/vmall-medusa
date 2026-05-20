import { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError } from "@medusajs/framework/utils"
import { addStoreCreditsToCartWorkflow } from "@medusajs/loyalty-plugin/workflows"
import { ApplyWalletSchema } from "../middlewares"

export async function POST(
  req: AuthenticatedMedusaRequest<ApplyWalletSchema>,
  res: MedusaResponse
) {
  const customerId = req.auth_context.actor_id
  const { cart_id, amount } = req.validatedBody

  const storeCreditService = req.scope.resolve("store_credit")
  const accounts = await storeCreditService.listStoreCreditAccounts({
    customer_id: customerId,
  })

  if (!accounts.length) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "No store credit account found. Make a deposit first."
    )
  }

  let applyAmount = amount
  if (!applyAmount) {
    const stats = await storeCreditService.retrieveAccountStats({
      account_id: accounts[0].id,
    })
    applyAmount = Number(stats.balance)
  }

  const { result } = await addStoreCreditsToCartWorkflow(req.scope)
    .run({
      input: {
        cart_id,
        amount: applyAmount,
      },
    })

  res.json({ credit_lines: result })
}
