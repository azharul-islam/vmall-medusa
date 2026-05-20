import { z } from "zod"

export const ApplyWalletSchema = z.object({
  cart_id: z.string().min(1),
  amount: z.number().min(0).optional(),
})

export const MockDepositSchema = z.object({
  amount: z.number().min(1).max(10000),
  currency_code: z.string().min(2).max(3),
})

export type ApplyWalletSchema = z.infer<typeof ApplyWalletSchema>
export type MockDepositSchema = z.infer<typeof MockDepositSchema>
