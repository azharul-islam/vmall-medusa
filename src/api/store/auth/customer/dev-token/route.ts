import { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import jwt from "jsonwebtoken"

export async function POST(
  req: MedusaRequest,
  res: MedusaResponse
) {
  const supabaseJwtSecret = process.env.SUPABASE_JWT_SECRET
  if (!supabaseJwtSecret) {
    throw new Error("SUPABASE_JWT_SECRET is not set")
  }

  const medusaJwtSecret = process.env.JWT_SECRET
  if (!medusaJwtSecret) {
    throw new Error("JWT_SECRET is not set")
  }

  const authHeader = req.headers.authorization
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing Authorization header" })
  }

  const supabaseToken = authHeader.split(" ")[1]

  let decoded: jwt.JwtPayload
  try {
    decoded = jwt.verify(supabaseToken, supabaseJwtSecret) as jwt.JwtPayload
  } catch {
    return res.status(401).json({ error: "Invalid Supabase token" })
  }

  const customerId = decoded.sub
  if (!customerId) {
    return res.status(401).json({ error: "Invalid Supabase token: missing sub claim" })
  }

  const token = jwt.sign(
    {
      actor_id: customerId,
      actor_type: "customer",
      auth_identity_id: customerId,
      app_metadata: {},
      user_metadata: {},
    },
    medusaJwtSecret,
    { expiresIn: "30d" }
  )

  res.json({ token, customer_id: customerId })
}