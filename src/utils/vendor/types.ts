import type { VendorPackage } from "../fleet/vendor-client"

export interface VendorCustomerArea {
  city: string | null
  province: string | null
}

export interface VendorOrderItemDto {
  id: string | null
  title: string | null
  product_title: string | null
  variant_title: string | null
  variant_sku: string | null
  quantity: number | null
  thumbnail: string | null
  unit_price: number | string | null
}

export interface VendorOrderSummaryDto {
  id: string | null
  display_id: string | number | null
  /** Vendor-scoped items subtotal: sum of included item unit_price * quantity (0 if none). */
  total: number | string | null
  currency_code: string | null
  status: string | null
  created_at: string | Date | null
  items: VendorOrderItemDto[]
  customer_area: VendorCustomerArea | null
}

export interface VendorFleetStatus {
  code: string | null
  status: string | null
  ready_at: string | null
  eta_at: string | null
}

export interface VendorOrderDto {
  shop_id: string | null
  order_id: string | null
  payout_status: string | null
  payout_amount: number | string | null
  commission_amount: number | string | null
  order: VendorOrderSummaryDto
  fleet: VendorFleetStatus | null
}

export interface VendorOrdersResponse {
  orders: VendorOrderDto[]
  fleet_unavailable: boolean
}

export interface MarkOrderReadyResponse {
  order_id: string
  already_ready: boolean
  package: {
    code: string | null
    status: string | null
    ready_at: string | null
    eta_at: string | null
  }
}

export type VendorPackageDto = VendorPackage

/**
 * Raw `shop_order` graph row shape (Medusa link table joined with `order`).
 * Only the fields listed in `VENDOR_ORDER_FIELDS` are populated.
 */
export interface VendorShopOrderGraphRow {
  shop_id?: string | null
  order_id?: string | null
  payout_status?: string | null
  payout_amount?: number | string | null
  commission_amount?: number | string | null
  order?: {
    id?: string | null
    display_id?: string | number | null
    total?: number | string | null
    currency_code?: string | null
    status?: string | null
    created_at?: string | Date | null
    items?: Array<Record<string, any>> | null
    shipping_address?: {
      city?: string | null
      province?: string | null
    } | null
    [key: string]: any
  } | null
  [key: string]: any
}
