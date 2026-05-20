import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import jwt from "jsonwebtoken"

export async function POST(
  req: MedusaRequest,
  res: MedusaResponse
) {
  const { customer_id } = req.body as { customer_id: string }

  if (!customer_id) {
    return res.status(400).json({ error: "customer_id is required" })
  }

  const secret = process.env.JWT_SECRET || "supersecret"
  const token = jwt.sign(
    {
      actor_id: customer_id,
      actor_type: "customer",
      auth_identity_id: customer_id,
      app_metadata: {},
      user_metadata: {},
    },
    secret,
    { expiresIn: "30d" }
  )

  res.json({ token, customer_id })
}
