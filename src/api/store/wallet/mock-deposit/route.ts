import { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MockDepositSchema } from "../middlewares"
import { mockDepositWorkflow } from "../../../../workflows/wallet/mock-deposit-workflow"

export async function POST(
  req: AuthenticatedMedusaRequest<MockDepositSchema>,
  res: MedusaResponse
) {
  if (process.env.NODE_ENV === "production") {
    return res.status(404).json({ error: "Not found" })
  }

  const customerId = req.auth_context.actor_id
  const { amount, currency_code } = req.validatedBody

  const { result } = await mockDepositWorkflow(req.scope)
    .run({
      input: {
        customerId,
        amount,
        currencyCode: currency_code,
      },
    })

  res.json(result)
}