import type { ReactNode } from "react"
import {
  Badge,
  Button,
  FocusModal,
  Text,
} from "@medusajs/ui"
import { ShoppingBag } from "@medusajs/icons"
import {
  canMarkReady,
  formatAmount,
  formatCustomerArea,
  formatDateTime,
  formatOrderTotal,
  formatReadyTime,
  getDeliveryLabel,
  isOrderReady,
  orderDisplayLabel,
  type VendorOrder,
  type VendorOrderItem,
} from "../../lib/vendor-orders"

interface OrderDetailModalProps {
  order: VendorOrder | null
  open: boolean
  onOpenChange: (open: boolean) => void
  fleetUnavailable: boolean
  isMarkingReady: boolean
  markingOrderId: string | null
  onMarkReady: (order: VendorOrder) => void
}

function itemLinePrice(item: VendorOrderItem, currency: string | null): string {
  if (item.unit_price === null || item.unit_price === undefined || item.unit_price === "") {
    return "—"
  }
  const unitPrice = Number(item.unit_price)
  if (!Number.isFinite(unitPrice)) return "—"
  const quantity = item.quantity ?? 1
  return formatAmount(unitPrice * quantity, currency)
}

function DetailField({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-y-1">
      <Text size="small" leading="compact" className="text-ui-fg-subtle">
        {label}
      </Text>
      {children}
    </div>
  )
}

export function OrderDetailModal({
  order,
  open,
  onOpenChange,
  fleetUnavailable,
  isMarkingReady,
  markingOrderId,
  onMarkReady,
}: OrderDetailModalProps) {
  const openWithOrder = open && Boolean(order)
  const orderLabel = order ? orderDisplayLabel(order) : ""
  const orderId = order?.order_id ?? null
  const canReady = order ? canMarkReady(order, fleetUnavailable) : false
  const isTarget = isMarkingReady && orderId !== null && markingOrderId === orderId
  const fleet = order?.fleet ?? null
  const pickupCode = fleet?.code?.trim() || null
  const deliveryLabel = order ? getDeliveryLabel(order, fleetUnavailable) : ""
  const ready = order ? isOrderReady(order) : false

  return (
    <FocusModal open={openWithOrder} onOpenChange={onOpenChange}>
      <FocusModal.Content>
        {order && (
          <div className="flex h-full flex-col overflow-hidden">
            <FocusModal.Header>
              <div className="flex items-center gap-x-2">
                {order.order.status && (
                  <Badge size="2xsmall" color="grey">
                    {order.order.status}
                  </Badge>
                )}
              </div>
            </FocusModal.Header>

            <FocusModal.Body className="flex-1 overflow-auto">
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-y-6 px-6 py-6">
                <div className="flex flex-col gap-y-2">
                  <FocusModal.Title className="txt-compact-large-plus text-ui-fg-base">
                    Order {orderLabel}
                  </FocusModal.Title>
                  <Text size="small" leading="compact" className="text-ui-fg-subtle">
                    Created {formatDateTime(order.order.created_at)} · Items total{" "}
                    {formatOrderTotal(order)}
                  </Text>
                </div>

                <div className="rounded-lg border border-ui-border-base bg-ui-bg-subtle px-6 py-5">
                  <Text
                    size="small"
                    leading="compact"
                    weight="plus"
                    className="text-ui-fg-subtle"
                  >
                    Pickup code
                  </Text>
                  <div
                    className="font-mono text-3xl font-semibold tracking-wider select-all"
                    aria-label={
                      pickupCode
                        ? `Pickup code ${pickupCode}`
                        : "Pickup code not synced"
                    }
                  >
                    {pickupCode ?? "Not synced"}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <DetailField label="Order status">
                    <Text size="small" leading="compact" weight="plus">
                      {order.order.status || "—"}
                    </Text>
                  </DetailField>
                  <DetailField label="Customer area">
                    <Text size="small" leading="compact" weight="plus">
                      {formatCustomerArea(order.order.customer_area)}
                    </Text>
                  </DetailField>
                  <DetailField label="Ready state">
                    <Text size="small" leading="compact" weight="plus">
                      {ready ? "Ready" : "Not ready"}
                    </Text>
                  </DetailField>
                  <DetailField label="Ready time">
                    <Text size="small" leading="compact" weight="plus">
                      {ready ? formatReadyTime(fleet?.ready_at) : "—"}
                    </Text>
                  </DetailField>
                  <DetailField label="Delivery state">
                    <div className="flex items-center gap-x-2">
                      <Badge
                        size="2xsmall"
                        color={ready ? "green" : "blue"}
                      >
                        {deliveryLabel}
                      </Badge>
                    </div>
                  </DetailField>
                  <DetailField label="Delivery ETA">
                    <Text size="small" leading="compact" weight="plus">
                      {formatDateTime(fleet?.eta_at)}
                    </Text>
                  </DetailField>
                  <DetailField label="Items total">
                    <Text size="small" leading="compact" weight="plus">
                      {formatOrderTotal(order)}
                    </Text>
                  </DetailField>
                </div>

                {(order.payout_status ||
                  order.payout_amount !== null ||
                  order.commission_amount !== null) && (
                  <div className="flex flex-col gap-y-3">
                    <Text size="small" leading="compact" weight="plus">
                      Payout
                    </Text>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <DetailField label="Payout status">
                        <Text size="small" leading="compact" weight="plus">
                          {order.payout_status || "—"}
                        </Text>
                      </DetailField>
                      <DetailField label="Payout amount">
                        <Text size="small" leading="compact" weight="plus">
                          {formatAmount(order.payout_amount)}
                        </Text>
                      </DetailField>
                      <DetailField label="Commission">
                        <Text size="small" leading="compact" weight="plus">
                          {formatAmount(order.commission_amount)}
                        </Text>
                      </DetailField>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-y-3">
                  <Text size="small" leading="compact" weight="plus">
                    Items ({order.order.items.length})
                  </Text>
                  {order.order.items.length === 0 ? (
                    <Text
                      size="small"
                      leading="compact"
                      className="text-ui-fg-subtle"
                    >
                      No items
                    </Text>
                  ) : (
                    <div className="flex flex-col gap-y-2">
                      {order.order.items.map((item, index) => {
                        const title =
                          item.product_title?.trim() ||
                          item.title?.trim() ||
                          "Item"
                        const linePrice = itemLinePrice(
                          item,
                          order.order.currency_code
                        )
                        return (
                          <div
                            key={item.id ?? `${index}:${title}`}
                            className="flex items-center gap-x-3 rounded-md border border-ui-border-base bg-ui-bg-component px-4 py-3"
                          >
                            <div className="size-10 shrink-0 overflow-hidden rounded-md bg-ui-bg-subtle">
                              {item.thumbnail ? (
                                <img
                                  src={item.thumbnail}
                                  alt={title}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center">
                                  <ShoppingBag className="size-4 text-ui-fg-muted" />
                                </div>
                              )}
                            </div>
                            <div className="flex min-w-0 flex-1 flex-col gap-y-0.5">
                              <Text
                                size="small"
                                leading="compact"
                                weight="plus"
                              >
                                {title}
                              </Text>
                              {item.variant_title && (
                                <Text
                                  size="small"
                                  leading="compact"
                                  className="text-ui-fg-subtle"
                                >
                                  {item.variant_title}
                                </Text>
                              )}
                              {item.variant_sku && (
                                <Text
                                  size="small"
                                  leading="compact"
                                  className="font-mono text-ui-fg-muted"
                                >
                                  SKU: {item.variant_sku}
                                </Text>
                              )}
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-y-0.5">
                              <Text
                                size="small"
                                leading="compact"
                                weight="plus"
                              >
                                {linePrice}
                              </Text>
                              <Text
                                size="small"
                                leading="compact"
                                className="text-ui-fg-subtle"
                              >
                                Qty {item.quantity ?? "—"}
                              </Text>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </FocusModal.Body>

            <FocusModal.Footer>
              <div className="flex items-center justify-end gap-x-2">
                <FocusModal.Close asChild>
                  <Button size="small" variant="secondary">
                    Close
                  </Button>
                </FocusModal.Close>
                <Button
                  size="small"
                  disabled={!canReady || isMarkingReady}
                  isLoading={isTarget}
                  onClick={() => onMarkReady(order)}
                  aria-label={`Mark order ${orderLabel} ready`}
                >
                  Mark ready
                </Button>
              </div>
            </FocusModal.Footer>
          </div>
        )}
      </FocusModal.Content>
    </FocusModal>
  )
}
