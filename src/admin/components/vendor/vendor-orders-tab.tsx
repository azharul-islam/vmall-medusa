import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Badge,
  Button,
  DataTable,
  Text,
  createDataTableColumnHelper,
  useDataTable,
} from "@medusajs/ui"
import { ArrowPath, BellAlert } from "@medusajs/icons"
import {
  VENDOR_CONNECTION_ISSUE_MESSAGE,
  VENDOR_FLEET_UNAVAILABLE_MESSAGE,
  canMarkReady,
  extractVendorError,
  formatAmount,
  formatCustomerArea,
  formatDateTime,
  formatOrderItemsSummary,
  getDeliveryLabel,
  getVendorOrdersErrorMessage,
  orderDisplayLabel,
  orderKey,
  type VendorOrder,
} from "../../lib/vendor-orders"
import type { VendorOrdersController } from "../../lib/useVendorOrders"
import { OrderDetailModal } from "./order-detail-modal"

const columnHelper = createDataTableColumnHelper<VendorOrder>()

const getPayoutBadgeClass = (status: string) => {
  switch (status) {
    case "paid":
      return "bg-ui-tag-green-bg text-ui-tag-green-text"
    case "processing":
      return "bg-ui-tag-blue-bg text-ui-tag-blue-text"
    case "pending":
      return "bg-ui-tag-orange-bg text-ui-tag-orange-text"
    case "failed":
      return "bg-ui-tag-red-bg text-ui-tag-red-text"
    default:
      return "bg-ui-bg-subtle text-ui-fg-subtle"
  }
}

const getDeliveryBadgeColor = (
  label: string
): "green" | "red" | "blue" | "orange" | "grey" | "purple" => {
  switch (label) {
    case "Ready":
    case "Delivered":
      return "green"
    case "Failed":
      return "red"
    case "Unavailable":
    case "Not synced":
      return "orange"
    case "Awaiting pickup":
    case "Picked up":
    case "Out for delivery":
      return "blue"
    case "At hub":
      return "purple"
    default:
      return "grey"
  }
}

function OrdersToolbar({
  controller,
}: {
  controller: VendorOrdersController
}) {
  const {
    soundEnabled,
    soundSupported,
    toggleSound,
    notificationLabel,
    notificationDisabled,
    notificationHidden,
    enableNotifications,
    isRefreshing,
    refetch,
  } = controller

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {soundSupported ? (
          <Button
            size="small"
            variant="secondary"
            aria-pressed={soundEnabled}
            aria-label={
              soundEnabled ? "Turn off sound alerts" : "Turn on sound alerts"
            }
            onClick={() => {
              void toggleSound()
            }}
          >
            {soundEnabled ? "Sound on" : "Turn on sound"}
          </Button>
        ) : (
          <Button size="small" variant="secondary" disabled>
            Sound unavailable
          </Button>
        )}
        {!notificationHidden && (
          <Button
            size="small"
            variant="secondary"
            disabled={notificationDisabled}
            aria-label={notificationLabel}
            onClick={() => {
              void enableNotifications()
            }}
          >
            <BellAlert />
            {notificationLabel}
          </Button>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        {isRefreshing && (
          <Text
            size="small"
            leading="compact"
            className="text-ui-fg-subtle"
            aria-live="off"
          >
            Updating…
          </Text>
        )}
        <Button
          size="small"
          variant="secondary"
          aria-label="Refresh orders"
          onClick={() => {
            void refetch()
          }}
        >
          <ArrowPath className={isRefreshing ? "animate-spin" : undefined} />
          Refresh
        </Button>
      </div>
    </div>
  )
}

function InitialOrdersError({
  error,
  onRetry,
}: {
  error: unknown
  onRetry: () => void
}) {
  const { status } = extractVendorError(error)
  const message = getVendorOrdersErrorMessage(error)

  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-y-3 border-y px-6 py-10 text-center"
    >
      <Text size="small" leading="compact" weight="plus">
        {message}
      </Text>
      {status !== 401 && (
        <Button size="small" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  )
}

export function VendorOrdersTab({
  controller,
}: {
  controller: VendorOrdersController
}) {
  const {
    orders,
    fleetUnavailable,
    isLoading,
    isError,
    error,
    hasData,
    refetch,
    newOrderKeys,
    dismissOrderKey,
    markReady,
    isMarkingReady,
    markingOrderId,
  } = controller

  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  const selectedOrder = useMemo(() => {
    if (!selectedKey) return null
    return orders.find((order) => orderKey(order) === selectedKey) ?? null
  }, [orders, selectedKey])

  // Close the modal if the selected order disappears from the live response.
  useEffect(() => {
    if (selectedKey && !selectedOrder) {
      setSelectedKey(null)
    }
  }, [selectedKey, selectedOrder])

  const openDetail = useCallback(
    (order: VendorOrder) => {
      const key = orderKey(order)
      dismissOrderKey(key)
      setSelectedKey(key)
    },
    [dismissOrderKey]
  )

  const columns = useMemo(
    () => [
      columnHelper.accessor("order.display_id", {
        header: "Order #",
        cell: ({ row }) => {
          const key = orderKey(row.original)
          const isNew = newOrderKeys.has(key)
          return (
            <div className="flex items-center gap-x-2">
              {isNew && (
                <span data-vendor-new-order="" className="sr-only">
                  New order
                </span>
              )}
              <Text size="small" leading="compact" weight="plus">
                {orderDisplayLabel(row.original)}
              </Text>
              {isNew && (
                <Badge size="2xsmall" color="blue">
                  New
                </Badge>
              )}
            </div>
          )
        },
      }),
      columnHelper.accessor("order.created_at", {
        header: "Created",
        cell: ({ getValue }) => (
          <Text size="small" leading="compact" className="text-ui-fg-subtle">
            {formatDateTime(getValue())}
          </Text>
        ),
      }),
      columnHelper.accessor("order.items", {
        header: "Items",
        cell: ({ getValue }) => (
          <Text size="small" leading="compact" className="text-ui-fg-subtle">
            {formatOrderItemsSummary(getValue())}
          </Text>
        ),
      }),
      columnHelper.accessor("order.customer_area", {
        header: "Customer area",
        cell: ({ getValue }) => (
          <Text size="small" leading="compact" className="text-ui-fg-subtle">
            {formatCustomerArea(getValue())}
          </Text>
        ),
      }),
      columnHelper.display({
        id: "pickup_code",
        header: "Pickup code",
        cell: ({ row }) => {
          const code = row.original.fleet?.code?.trim()
          return code ? (
            <Text size="small" leading="compact" className="font-mono">
              {code}
            </Text>
          ) : (
            <Text size="small" leading="compact" className="text-ui-fg-subtle">
              Not synced
            </Text>
          )
        },
      }),
      columnHelper.display({
        id: "delivery_state",
        header: "Delivery",
        cell: ({ row }) => {
          const label = getDeliveryLabel(row.original, fleetUnavailable)
          return (
            <Badge size="2xsmall" color={getDeliveryBadgeColor(label)}>
              {label}
            </Badge>
          )
        },
      }),
      columnHelper.accessor("payout_status", {
        header: "Payout Status",
        cell: ({ getValue }) => {
          const status = getValue() ?? ""
          return (
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${getPayoutBadgeClass(status)}`}
            >
              {status || "—"}
            </span>
          )
        },
      }),
      columnHelper.accessor("payout_amount", {
        header: "Payout",
        cell: ({ getValue }) => (
          <Text size="small" leading="compact" className="text-ui-fg-subtle">
            {formatAmount(getValue())}
          </Text>
        ),
      }),
      columnHelper.accessor("commission_amount", {
        header: "Commission",
        cell: ({ getValue }) => (
          <Text size="small" leading="compact" className="text-ui-fg-subtle">
            {formatAmount(getValue())}
          </Text>
        ),
      }),
      columnHelper.display({
        id: "actions",
        header: "",
        cell: ({ row }) => {
          const order = row.original
          const label = orderDisplayLabel(order)
          const readyEligible = canMarkReady(order, fleetUnavailable)
          const isTarget =
            isMarkingReady &&
            markingOrderId !== null &&
            markingOrderId === order.order_id
          return (
            <div className="flex h-12 items-center justify-end gap-x-2">
              <Button
                size="small"
                variant="secondary"
                aria-label={`View details for order ${label}`}
                onClick={() => openDetail(order)}
              >
                View
              </Button>
              <Button
                size="small"
                disabled={!readyEligible || isMarkingReady}
                isLoading={isTarget}
                aria-label={`Mark order ${label} ready`}
                onClick={() => markReady(order)}
              >
                Mark ready
              </Button>
            </div>
          )
        },
      }),
    ],
    [
      dismissOrderKey,
      fleetUnavailable,
      isMarkingReady,
      markingOrderId,
      markReady,
      newOrderKeys,
      openDetail,
    ]
  )

  const table = useDataTable<VendorOrder>({
    data: orders,
    columns,
    getRowId: (row) => orderKey(row),
    rowCount: orders.length,
    isLoading: isLoading && !hasData,
  })

  return (
    <div className="flex flex-col gap-y-4">
      <OrdersToolbar controller={controller} />

      {fleetUnavailable && (
        <div
          role="status"
          className="rounded-md bg-ui-tag-orange-bg px-4 py-2"
        >
          <Text
            size="small"
            leading="compact"
            weight="plus"
            className="text-ui-tag-orange-text"
          >
            {VENDOR_FLEET_UNAVAILABLE_MESSAGE}
          </Text>
        </div>
      )}

      {isError && hasData && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-ui-tag-orange-bg px-4 py-2"
        >
          <Text
            size="small"
            leading="compact"
            weight="plus"
            className="text-ui-tag-orange-text"
          >
            {VENDOR_CONNECTION_ISSUE_MESSAGE}
          </Text>
          <Button
            size="small"
            variant="secondary"
            onClick={() => {
              void refetch()
            }}
          >
            Retry
          </Button>
        </div>
      )}

      {isError && !hasData ? (
        <InitialOrdersError
          error={error}
          onRetry={() => {
            void refetch()
          }}
        />
      ) : isLoading && !hasData ? (
        <DataTable instance={table}>
          <DataTable.Table />
        </DataTable>
      ) : hasData && orders.length === 0 ? (
        <div className="flex items-center justify-center border-y px-6 py-10">
          <Text size="small" leading="compact" className="text-ui-fg-subtle">
            No orders yet.
          </Text>
        </div>
      ) : (
        <DataTable instance={table}>
          <DataTable.Table />
        </DataTable>
      )}

      <OrderDetailModal
        order={selectedOrder}
        open={selectedKey !== null && selectedOrder !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedKey(null)
        }}
        fleetUnavailable={fleetUnavailable}
        isMarkingReady={isMarkingReady}
        markingOrderId={markingOrderId}
        onMarkReady={markReady}
      />
    </div>
  )
}
