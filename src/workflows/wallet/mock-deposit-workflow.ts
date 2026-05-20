import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk"
import { createWorkflow, WorkflowResponse } from "@medusajs/framework/workflows-sdk"

export type MockDepositWorkflowInput = {
  customerId: string
  amount: number
  currencyCode: string
}

const findOrCreateAccountStep = createStep(
  "find-or-create-account",
  async (input: { customerId: string; currencyCode: string }, { container }) => {
    const storeCreditService = container.resolve("store_credit")
    const accounts = await storeCreditService.listStoreCreditAccounts({
      customer_id: input.customerId,
      currency_code: input.currencyCode,
    })
    let account = accounts[0]
    if (!account) {
      account = await storeCreditService.createStoreCreditAccounts({
        customer_id: input.customerId,
        currency_code: input.currencyCode,
      })
    }
    return new StepResponse(account.id)
  }
)

const creditAccountStep = createStep(
  "credit-account",
  async (input: { accountId: string; amount: number }, { container }) => {
    const storeCreditService = container.resolve("store_credit")
    const [transaction] = await storeCreditService.creditAccounts([{
      account_id: input.accountId,
      amount: input.amount,
      reference: "mock_deposit",
      reference_id: `mock_${Date.now()}`,
      note: "Mock deposit (demo)",
    }])
    const stats = await storeCreditService.retrieveAccountStats({
      account_id: input.accountId,
    })
    return new StepResponse(
      { transaction, balance: stats.balance },
      { accountId: input.accountId, transactionId: transaction.id }
    )
  },
  async (compensateData, { container }) => {
    if (!compensateData) return
  }
)

export const mockDepositWorkflow = createWorkflow(
  "mock-deposit",
  function (input: MockDepositWorkflowInput) {
    const accountId = findOrCreateAccountStep(input)
    const result = creditAccountStep({ accountId, amount: input.amount })
    return new WorkflowResponse(result)
  }
)
