export interface LoggerLike {
  info: (message: string) => void
  warn: (message: string) => void
  error: (message: string) => void
  debug?: (message: string) => void
}

export interface GraphQuery {
  graph: (input: {
    entity: string
    fields: string[]
    filters?: Record<string, any>
  }) => Promise<{ data: any[] }>
}

export interface LinkLike {
  create: (input: Record<string, any>) => Promise<any>
}

export interface OrderShopInfo {
  id: string
  name: string | null
  commission_rate: number | string | null
}

export interface OrderShopGroup {
  shop: OrderShopInfo
  items: any[]
  total: number
}

export type FleetOriginSource = "mall_shop" | "stock_location" | "none"

export interface FleetOrigin {
  source: FleetOriginSource
  mall_id: string | null
  mall_name: string | null
  floor: string | null
  unit_number: string | null
  address: string | null
  lat: number | null
  lng: number | null
}

export interface DropoffOverride {
  name?: string
  phone?: string
  address?: string
  area?: string
  lat?: number | string
  lng?: number | string
  notes?: string | null
}

export interface FleetDropoff {
  name: string
  phone: string
  address: string
  area: string
  notes: string | null
  lat: number | null
  lng: number | null
}

export interface FleetOrderItem {
  product_id: string | null
  variant_id: string | null
  title: string
  variant_title: string | null
  sku: string | null
  quantity: number
  thumbnail: string | null
}

export interface FleetShopGroup {
  shop_id: string
  shop_name: string
  origin: FleetOrigin
  ready_at: null
  items: FleetOrderItem[]
}

export interface FleetOrderPayload {
  order_id: string
  order_display_id: string
  currency_code: string
  policy_name: null
  shop_groups: FleetShopGroup[]
  dropoff: FleetDropoff
}

export type SyncOrderStatus = "synced" | "replayed" | "skipped" | "failed"

export type SyncSkipReason =
  | "order_not_found"
  | "no_shop_groups"
  | "missing_payload"

export interface SyncOrderError {
  message: string
  status: number | null
  code: string
  retryable: boolean
  detail?: string
}

export interface SyncOrderResult {
  status: SyncOrderStatus
  order_id: string
  shop_groups: number
  links_created: number
  links_skipped: number
  links_failed: number
  missing?: string[]
  fleet?: any
  error?: SyncOrderError
  reason?: SyncSkipReason
}
