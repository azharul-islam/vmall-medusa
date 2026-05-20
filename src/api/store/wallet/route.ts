import { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse
) {
  const customerId = req.auth_context.actor_id

  const storeCreditService = req.scope.resolve("store_credit")

  const accounts = await storeCreditService.listStoreCreditAccounts(
    { customer_id: customerId },
    { relations: ["transactions"] }
  )

  const transactions = accounts.flatMap((a: any) =>
    (a.transactions || []).map((t: any) => ({ ...t, account_id: a.id }))
  ).sort(
    (a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  ).slice(0, 50)

  res.json({ accounts, transactions })
}
