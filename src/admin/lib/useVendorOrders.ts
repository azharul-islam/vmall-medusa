import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "@medusajs/ui"
import { sdk } from "./sdk"
import {
  createNewOrderTracker,
  getMarkReadyErrorMessage,
  orderKey,
  sortVendorOrders,
  type MarkOrderReadyResponse,
  type NewOrderTracker,
  type VendorOrder,
  type VendorOrdersResponse,
} from "./vendor-orders"
import {
  enableChime,
  formatNewOrderMessage,
  getNotificationPermission,
  isChimeSupported,
  isNotificationPermissionDisabled,
  isNotificationSupported,
  notificationPermissionLabel,
  playChime,
  readSoundEnabled,
  requestNotificationPermission,
  showNewOrderNotification,
  unlockChime,
  writeSoundEnabled,
  type VendorNotificationPermission,
} from "./vendor-alerts"

export const VENDOR_ORDERS_POLL_INTERVAL_MS = 5000
export const VENDOR_ORDERS_QUERY_KEY = "vendor-orders"

export interface UseVendorOrdersOptions {
  shopId: string | null | undefined
  activeTab: string
  onOpenOrders: () => void
}

interface MarkReadyVariables {
  orderId: string
  key: string
}

function getBrowserStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null
  } catch {
    return null
  }
}

function isDocumentHidden(): boolean {
  if (typeof document === "undefined") return false
  return document.visibilityState !== "visible"
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const key of a) {
    if (!b.has(key)) return false
  }
  return true
}

function pruneAndAddKeys(
  previous: Set<string>,
  allowed: Set<string>,
  additions: string[]
): Set<string> {
  const next = new Set<string>()
  for (const key of previous) {
    if (allowed.has(key)) next.add(key)
  }
  for (const key of additions) next.add(key)
  return setsEqual(next, previous) ? previous : next
}



/**
 * Polls `/admin/vendor/orders` every 5 seconds (including in background tabs),
 * tracks the initial baseline, highlights/notifies new orders and exposes the
 * mark-ready mutation.
 */
export function useVendorOrders({
  shopId,
  activeTab,
  onOpenOrders,
}: UseVendorOrdersOptions) {
  const queryClient = useQueryClient()
  const trackerRef = useRef<NewOrderTracker | null>(null)
  if (trackerRef.current === null) {
    trackerRef.current = createNewOrderTracker()
  }

  const activeTabRef = useRef(activeTab)
  activeTabRef.current = activeTab
  const onOpenOrdersRef = useRef(onOpenOrders)
  onOpenOrdersRef.current = onOpenOrders

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    readSoundEnabled(getBrowserStorage())
  )
  const soundEnabledRef = useRef(soundEnabled)
  soundEnabledRef.current = soundEnabled

  const [notificationPermission, setNotificationPermission] =
    useState<VendorNotificationPermission>(() => getNotificationPermission())

  const [newOrderKeys, setNewOrderKeys] = useState<Set<string>>(
    () => new Set<string>()
  )
  const [unreadKeys, setUnreadKeys] = useState<Set<string>>(
    () => new Set<string>()
  )
  const [announcement, setAnnouncement] = useState("")

  const query = useQuery<VendorOrdersResponse>({
    queryKey: [VENDOR_ORDERS_QUERY_KEY, shopId],
    queryFn: () =>
      sdk.client.fetch<VendorOrdersResponse>("/admin/vendor/orders"),
    enabled: Boolean(shopId),
    refetchInterval: VENDOR_ORDERS_POLL_INTERVAL_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    retry: 1,
    retryDelay: 1000,
    placeholderData: (previousData, previousQuery) => {
      if (previousQuery?.queryKey?.[1] !== shopId) return undefined
      return previousData
    },
  })

  const orders = useMemo(
    () => sortVendorOrders(query.data?.orders ?? []),
    [query.data]
  )
  const fleetUnavailable = query.data?.fleet_unavailable === true
  const hasData = query.data !== undefined

  // Reset tracking state whenever the active shop changes.
  useEffect(() => {
    trackerRef.current?.reset()
    setNewOrderKeys(new Set<string>())
    setUnreadKeys(new Set<string>())
    setAnnouncement("")
  }, [shopId])

  // Observe each successful response for new order keys.
  useEffect(() => {
    if (!shopId || !query.data) return
    const tracker = trackerRef.current
    if (!tracker) return

    const currentOrders = sortVendorOrders(query.data.orders ?? [])
    const result = tracker.observe(currentOrders)
    const currentKeySet = new Set(currentOrders.map((order) => orderKey(order)))

    setNewOrderKeys((previous) =>
      pruneAndAddKeys(previous, currentKeySet, result.newKeys)
    )

    setUnreadKeys((previous) => {
      const viewingOrdersVisible =
        activeTabRef.current === "orders" && !isDocumentHidden()
      return pruneAndAddKeys(
        previous,
        currentKeySet,
        viewingOrdersVisible ? [] : result.newKeys
      )
    })

    if (!result.baseline && result.newKeys.length > 0) {
      const newKeySet = new Set(result.newKeys)
      const newOrders = currentOrders.filter((order) =>
        newKeySet.has(orderKey(order))
      )
      const message = formatNewOrderMessage(newOrders)
      if (message.count > 0) {
        toast.info(message.title, {
          description: message.description,
          duration: 8000,
        })
        setAnnouncement(message.announcement)
        if (soundEnabledRef.current) {
          playChime()
        }
        showNewOrderNotification(newOrders, () => onOpenOrdersRef.current())
      }
    }
  }, [query.data, shopId])

  // Clear unread only while the Orders tab is active and the page is visible.
  useEffect(() => {
    const clearIfViewing = () => {
      if (activeTab === "orders" && !isDocumentHidden()) {
        setUnreadKeys((previous) =>
          previous.size === 0 ? previous : new Set<string>()
        )
      }
    }

    clearIfViewing()
    if (typeof document === "undefined") return
    document.addEventListener("visibilitychange", clearIfViewing)
    return () => {
      document.removeEventListener("visibilitychange", clearIfViewing)
    }
  }, [activeTab])

  // A persisted sound preference needs a user gesture to resume the context.
  useEffect(() => {
    if (!soundEnabled || typeof window === "undefined") return
    if (!isChimeSupported()) return

    const handlePointerDown = () => {
      void unlockChime().finally(() => {
        window.removeEventListener("pointerdown", handlePointerDown)
      })
    }
    window.addEventListener("pointerdown", handlePointerDown)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown)
    }
  }, [soundEnabled])

  const toggleSound = useCallback(async () => {
    if (!isChimeSupported()) return
    if (soundEnabled) {
      setSoundEnabled(false)
      writeSoundEnabled(false, getBrowserStorage())
      return
    }
    const enabled = await enableChime()
    if (!enabled) {
      toast.error(
        "Could not enable sound. Check your browser audio settings."
      )
      return
    }
    setSoundEnabled(true)
    writeSoundEnabled(true, getBrowserStorage())
  }, [soundEnabled])

  const requestNotifications = useCallback(async () => {
    if (!isNotificationSupported()) {
      setNotificationPermission("unsupported")
      return
    }
    const result = await requestNotificationPermission()
    setNotificationPermission(result)
  }, [])

  const dismissOrderKey = useCallback((key: string) => {
    setNewOrderKeys((previous) => {
      if (!previous.has(key)) return previous
      const next = new Set(previous)
      next.delete(key)
      return next
    })
    setUnreadKeys((previous) => {
      if (!previous.has(key)) return previous
      const next = new Set(previous)
      next.delete(key)
      return next
    })
  }, [])

  const markReadyMutation = useMutation<
    MarkOrderReadyResponse,
    unknown,
    MarkReadyVariables
  >({
    mutationFn: ({ orderId }) =>
      sdk.client.fetch<MarkOrderReadyResponse>(
        `/admin/vendor/orders/${encodeURIComponent(orderId)}/ready`,
        { method: "POST" }
      ),
    onSuccess: (result, variables) => {
      queryClient.setQueryData<VendorOrdersResponse>(
        [VENDOR_ORDERS_QUERY_KEY, shopId],
        (previous) => {
          if (!previous) return previous
          return {
            ...previous,
            orders: previous.orders.map((order) => {
              const matches =
                order.order_id === variables.orderId ||
                order.order_id === result.order_id
              if (!matches) return order
              return {
                ...order,
                fleet: {
                  code: result.package?.code ?? null,
                  status: result.package?.status ?? null,
                  ready_at: result.package?.ready_at ?? null,
                  eta_at: result.package?.eta_at ?? null,
                },
              }
            }),
          }
        }
      )
      dismissOrderKey(variables.key)
      queryClient.invalidateQueries({
        queryKey: [VENDOR_ORDERS_QUERY_KEY, shopId],
      })
      if (result.already_ready) {
        toast.info("Order was already marked ready")
      } else {
        toast.success("Order marked ready")
      }
    },
    onError: (error) => {
      toast.error(getMarkReadyErrorMessage(error))
    },
  })

  const markReady = useCallback(
    (order: VendorOrder) => {
      const orderId = order.order_id?.trim()
      if (!orderId) return
      markReadyMutation.mutate({ orderId, key: orderKey(order) })
    },
    [markReadyMutation]
  )

  const isMarkingReady = markReadyMutation.isPending
  const markingOrderId = isMarkingReady
    ? markReadyMutation.variables?.orderId ?? null
    : null

  const notificationSupported = isNotificationSupported()

  return {
    orders,
    fleetUnavailable,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    isRefreshing: query.isFetching && !query.isLoading,
    isError: query.isError,
    error: query.error,
    hasData,
    refetch: query.refetch,
    newOrderKeys,
    unreadCount: unreadKeys.size,
    announcement,
    dismissOrderKey,
    markReady,
    isMarkingReady,
    markingOrderId,
    soundEnabled,
    soundSupported: isChimeSupported(),
    toggleSound,
    notificationPermission,
    notificationLabel: notificationPermissionLabel(notificationPermission),
    notificationDisabled:
      isNotificationPermissionDisabled(notificationPermission),
    notificationHidden: !notificationSupported,
    enableNotifications: requestNotifications,
  }
}

export type VendorOrdersController = ReturnType<typeof useVendorOrders>
