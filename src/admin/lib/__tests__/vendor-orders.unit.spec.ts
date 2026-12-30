import {
  canMarkReady,
  createNewOrderTracker,
  detectNewOrderIds,
  extractVendorError,
  formatAmount,
  formatCustomerArea,
  formatDateTime,
  formatOrderItemsSummary,
  formatOrderTotal,
  formatReadyTime,
  getDeliveryLabel,
  getMarkReadyErrorMessage,
  getVendorOrdersErrorMessage,
  isOrderReady,
  orderDisplayLabel,
  orderKey,
  sortVendorOrders,
  MARK_READY_FLEET_UNAVAILABLE_MESSAGE,
  MARK_READY_GENERIC_ERROR_MESSAGE,
  MARK_READY_NOT_MARKABLE_MESSAGE,
  MARK_READY_NOT_SYNCED_MESSAGE,
  VENDOR_ORDERS_RETRY_MESSAGE,
  VENDOR_ORDERS_UNAVAILABLE_MESSAGE,
  VENDOR_SESSION_EXPIRED_MESSAGE,
  type VendorFleetStatus,
  type VendorOrder,
  type VendorOrderSummary,
} from "../vendor-orders"

function makeOrder(
  overrides: Partial<VendorOrder> = {},
  orderOverrides: Partial<VendorOrderSummary> = {}
): VendorOrder {
  const base: VendorOrder = {
    shop_id: "shop_1",
    order_id: "order_1",
    payout_status: "pending",
    payout_amount: 10,
    commission_amount: 2,
    order: {
      id: "order_1",
      display_id: "1001",
      total: 12.5,
      currency_code: "usd",
      status: "pending",
      created_at: "2026-01-02T10:00:00.000Z",
      items: [],
      customer_area: null,
    },
    fleet: null,
  }
  return {
    ...base,
    ...overrides,
    order: { ...base.order, ...orderOverrides },
  }
}

function fleet(overrides: Partial<VendorFleetStatus> = {}): VendorFleetStatus {
  return {
    code: "VM-1001-A",
    status: "to_pick",
    ready_at: null,
    eta_at: null,
    ...overrides,
  }
}

describe("orderKey", () => {
  it("builds a composite shop_id:order_id key", () => {
    expect(orderKey({ shop_id: "shop_1", order_id: "order_1" })).toBe(
      "shop_1:order_1"
    )
  })

  it("handles null ids without failing", () => {
    expect(orderKey({ shop_id: null, order_id: null })).toBe(":")
    expect(orderKey({ shop_id: "shop_1", order_id: null })).toBe("shop_1:")
  })
})

describe("detectNewOrderIds", () => {
  it("returns only unseen keys in response order", () => {
    const orders = [
      makeOrder({ order_id: "b" }),
      makeOrder({ order_id: "a" }),
      makeOrder({ order_id: "c" }),
    ]
    const seen = new Set(["shop_1:a"])
    expect(detectNewOrderIds(orders, seen)).toEqual([
      "shop_1:b",
      "shop_1:c",
    ])
  })

  it("dedupes duplicate keys in the same response", () => {
    const orders = [
      makeOrder({ order_id: "a" }),
      makeOrder({ order_id: "a" }),
    ]
    expect(detectNewOrderIds(orders, new Set())).toEqual(["shop_1:a"])
  })
})

describe("createNewOrderTracker", () => {
  it("treats the first observe as baseline and emits no new keys", () => {
    const tracker = createNewOrderTracker()
    const result = tracker.observe([makeOrder({ order_id: "a" })])
    expect(result).toEqual({ baseline: true, newKeys: [] })

    const second = tracker.observe([
      makeOrder({ order_id: "a" }),
      makeOrder({ order_id: "b" }),
    ])
    expect(second).toEqual({ baseline: false, newKeys: ["shop_1:b"] })
  })

  it("does not report seen orders again and preserves order", () => {
    const tracker = createNewOrderTracker()
    tracker.observe([makeOrder({ order_id: "a" })])
    expect(
      tracker.observe([
        makeOrder({ order_id: "c" }),
        makeOrder({ order_id: "b" }),
        makeOrder({ order_id: "c" }),
      ])
    ).toEqual({ baseline: false, newKeys: ["shop_1:c", "shop_1:b"] })
    expect(
      tracker.observe([
        makeOrder({ order_id: "a" }),
        makeOrder({ order_id: "b" }),
        makeOrder({ order_id: "c" }),
      ])
    ).toEqual({ baseline: false, newKeys: [] })
  })

  it("establishes a baseline from an empty first list", () => {
    const tracker = createNewOrderTracker()
    expect(tracker.observe([])).toEqual({ baseline: true, newKeys: [] })
    expect(tracker.observe([makeOrder({ order_id: "a" })])).toEqual({
      baseline: false,
      newKeys: ["shop_1:a"],
    })
  })

  it("does not treat a removed-then-reappearing order as new", () => {
    const tracker = createNewOrderTracker()
    tracker.observe([
      makeOrder({ order_id: "a" }),
      makeOrder({ order_id: "b" }),
    ])
    expect(tracker.observe([makeOrder({ order_id: "a" })])).toEqual({
      baseline: false,
      newKeys: [],
    })
    expect(
      tracker.observe([
        makeOrder({ order_id: "a" }),
        makeOrder({ order_id: "b" }),
      ])
    ).toEqual({ baseline: false, newKeys: [] })
  })

  it("reset clears baseline and history", () => {
    const tracker = createNewOrderTracker()
    tracker.observe([makeOrder({ order_id: "a" })])
    tracker.reset()
    expect(tracker.observe([makeOrder({ order_id: "a" })])).toEqual({
      baseline: true,
      newKeys: [],
    })
    expect(tracker.observe([makeOrder({ order_id: "b" })])).toEqual({
      baseline: false,
      newKeys: ["shop_1:b"],
    })
  })
})

describe("sortVendorOrders", () => {
  it("sorts newest first and places invalid dates last", () => {
    const sorted = sortVendorOrders([
      makeOrder({ order_id: "invalid" }, { created_at: "nope" }),
      makeOrder({ order_id: "old" }, { created_at: "2026-01-01T00:00:00Z" }),
      makeOrder({ order_id: "missing" }, { created_at: null }),
      makeOrder({ order_id: "new" }, { created_at: "2026-01-03T00:00:00Z" }),
    ])
    expect(sorted.map((o) => o.order_id)).toEqual([
      "new",
      "old",
      "invalid",
      "missing",
    ])
  })

  it("breaks timestamp ties deterministically by order key", () => {
    const sameTime = "2026-01-02T10:00:00Z"
    const a = sortVendorOrders([
      makeOrder({ order_id: "b" }, { created_at: sameTime }),
      makeOrder({ order_id: "a" }, { created_at: sameTime }),
    ])
    const b = sortVendorOrders([
      makeOrder({ order_id: "a" }, { created_at: sameTime }),
      makeOrder({ order_id: "b" }, { created_at: sameTime }),
    ])
    expect(a.map((o) => o.order_id)).toEqual(["a", "b"])
    expect(b.map((o) => o.order_id)).toEqual(["a", "b"])
  })

  it("does not mutate the input array", () => {
    const input = [
      makeOrder({ order_id: "a" }, { created_at: "2026-01-01T00:00:00Z" }),
      makeOrder({ order_id: "b" }, { created_at: "2026-01-02T00:00:00Z" }),
    ]
    sortVendorOrders(input)
    expect(input.map((o) => o.order_id)).toEqual(["a", "b"])
  })
})

describe("formatCustomerArea", () => {
  it("formats both, city-only, province-only and deduped areas", () => {
    expect(formatCustomerArea({ city: "Karachi", province: "Sindh" })).toBe(
      "Karachi, Sindh"
    )
    expect(formatCustomerArea({ city: "Karachi", province: null })).toBe(
      "Karachi"
    )
    expect(formatCustomerArea({ city: "", province: "Sindh" })).toBe("Sindh")
    expect(formatCustomerArea({ city: "Karachi", province: "karachi" })).toBe(
      "Karachi"
    )
  })

  it("returns an em dash for blank or missing areas", () => {
    expect(formatCustomerArea({ city: "  ", province: "" })).toBe("—")
    expect(formatCustomerArea(null)).toBe("—")
    expect(formatCustomerArea(undefined)).toBe("—")
  })
})

describe("formatOrderItemsSummary", () => {
  const item = (overrides: Record<string, unknown> = {}) => ({
    id: "item_1",
    title: "Fallback title",
    product_title: "Shirt",
    variant_title: "Blue / M",
    variant_sku: "SKU-1",
    quantity: 2,
    thumbnail: null,
    unit_price: 10,
    ...overrides,
  })

  it("formats quantity, product title and variant", () => {
    expect(formatOrderItemsSummary([item() as any])).toBe(
      "2 × Shirt (Blue / M)"
    )
  })

  it("caps the list with +N more", () => {
    expect(
      formatOrderItemsSummary(
        [
          item() as any,
          item({ product_title: "Pants", variant_title: null }) as any,
          item({ product_title: "Shoes", variant_title: null }) as any,
        ],
        2
      )
    ).toBe("2 × Shirt (Blue / M), 2 × Pants +1 more")
  })

  it("falls back to item title and handles empty lists", () => {
    expect(
      formatOrderItemsSummary([
        item({ product_title: null, variant_title: null }) as any,
      ])
    ).toBe("2 × Fallback title")
    expect(formatOrderItemsSummary([])).toBe("—")
    expect(formatOrderItemsSummary(null)).toBe("—")
  })

  it("defaults a null quantity to 1", () => {
    expect(
      formatOrderItemsSummary([
        item({ quantity: null, variant_title: null }) as any,
      ])
    ).toBe("1 × Shirt")
  })
})

describe("isOrderReady", () => {
  it("is true only when fleet.ready_at is a non-empty string", () => {
    expect(isOrderReady({ fleet: fleet({ ready_at: "2026-01-02T12:00:00Z" }) })).toBe(
      true
    )
    expect(isOrderReady({ fleet: fleet({ ready_at: "" }) })).toBe(false)
    expect(isOrderReady({ fleet: fleet({ ready_at: "   " }) })).toBe(false)
    expect(isOrderReady({ fleet: fleet({ ready_at: null }) })).toBe(false)
    expect(isOrderReady({ fleet: null })).toBe(false)
  })
})

describe("canMarkReady", () => {
  const statuses = [
    "to_pick",
    "picked",
    "at_hub",
    "out_for_delivery",
    "delivered",
    "failed",
    null,
  ]

  it.each(statuses)(
    "is eligible only for to_pick without ready_at (status=%s)",
    (status) => {
      const order = makeOrder({
        fleet: fleet({ status, ready_at: null }),
      })
      expect(canMarkReady(order, false)).toBe(status === "to_pick")
    }
  )

  it("is false when fleet is unavailable, missing, already ready or order_id is missing", () => {
    expect(
      canMarkReady(makeOrder({ fleet: fleet() }), true)
    ).toBe(false)
    expect(canMarkReady(makeOrder({ fleet: null }), false)).toBe(false)
    expect(
      canMarkReady(
        makeOrder({ fleet: fleet({ ready_at: "2026-01-02T12:00:00Z" }) }),
        false
      )
    ).toBe(false)
    expect(
      canMarkReady(makeOrder({ order_id: null, fleet: fleet() }), false)
    ).toBe(false)
  })
})

describe("getDeliveryLabel", () => {
  it("maps package statuses to readable labels", () => {
    expect(
      getDeliveryLabel(makeOrder({ fleet: fleet({ status: "to_pick" }) }), false)
    ).toBe("Awaiting pickup")
    expect(
      getDeliveryLabel(makeOrder({ fleet: fleet({ status: "picked" }) }), false)
    ).toBe("Picked up")
    expect(
      getDeliveryLabel(makeOrder({ fleet: fleet({ status: "at_hub" }) }), false)
    ).toBe("At hub")
    expect(
      getDeliveryLabel(
        makeOrder({ fleet: fleet({ status: "out_for_delivery" }) }),
        false
      )
    ).toBe("Out for delivery")
    expect(
      getDeliveryLabel(
        makeOrder({ fleet: fleet({ status: "delivered" }) }),
        false
      )
    ).toBe("Delivered")
    expect(
      getDeliveryLabel(makeOrder({ fleet: fleet({ status: "failed" }) }), false)
    ).toBe("Failed")
  })

  it("prioritizes not synced, unavailable and ready", () => {
    expect(getDeliveryLabel(makeOrder({ fleet: null }), false)).toBe("Not synced")
    expect(getDeliveryLabel(makeOrder({ fleet: fleet() }), true)).toBe(
      "Unavailable"
    )
    expect(
      getDeliveryLabel(
        makeOrder({
          fleet: fleet({
            status: "to_pick",
            ready_at: "2026-01-02T12:00:00Z",
          }),
        }),
        false
      )
    ).toBe("Ready")
    expect(getDeliveryLabel(makeOrder({ fleet: fleet({ status: "mystery" }) }), false)).toBe(
      "mystery"
    )
    expect(getDeliveryLabel(makeOrder({ fleet: fleet({ status: null }) }), false)).toBe(
      "Unknown"
    )
  })
})

describe("formatDateTime / formatReadyTime", () => {
  it("formats local dates and handles invalid values", () => {
    expect(formatDateTime(new Date(2026, 0, 2, 14, 5))).toBe(
      "Jan 2, 2026, 02:05 PM"
    )
    expect(formatDateTime(new Date(2026, 0, 2, 0, 0))).toBe(
      "Jan 2, 2026, 12:00 AM"
    )
    expect(formatDateTime("not a date")).toBe("—")
    expect(formatDateTime(null)).toBe("—")
    expect(formatReadyTime(new Date(2026, 0, 2, 14, 5))).toBe(
      "Jan 2, 2026, 02:05 PM"
    )
    expect(formatReadyTime(undefined)).toBe("—")
  })
})

describe("formatAmount / formatOrderTotal", () => {
  it("formats numeric, string and invalid amounts", () => {
    expect(formatAmount(12.5, "usd")).toBe("12.50 USD")
    expect(formatAmount("49.99")).toBe("49.99")
    expect(formatAmount(null)).toBe("—")
    expect(formatAmount("")).toBe("—")
    expect(formatAmount("abc")).toBe("—")
    expect(formatOrderTotal(makeOrder())).toBe("12.50 USD")
  })

  it("includes a currency code and falls back for missing totals", () => {
    expect(
      formatOrderTotal(makeOrder({}, { total: 100, currency_code: "pkr" }))
    ).toBe("100.00 PKR")
    expect(
      formatOrderTotal(makeOrder({}, { total: null, currency_code: null }))
    ).toBe("—")
  })
})

describe("orderDisplayLabel", () => {
  it("prefers #display_id and falls back to order id / order_id", () => {
    expect(orderDisplayLabel(makeOrder())).toBe("#1001")
    expect(orderDisplayLabel(makeOrder({}, { display_id: null }))).toBe(
      "#order_1"
    )
    expect(
      orderDisplayLabel(
        makeOrder({ order_id: "fallback" }, { display_id: null, id: null })
      )
    ).toBe("#fallback")
    expect(
      orderDisplayLabel(
        makeOrder({ order_id: null }, { display_id: null, id: null })
      )
    ).toBe("—")
  })
})

describe("error extraction and messages", () => {
  it("extracts status/code from FetchError-like and response-like shapes", () => {
    expect(
      extractVendorError({
        status: 409,
        code: "package_not_markable",
        message: "Conflict",
      })
    ).toEqual({
      status: 409,
      code: "package_not_markable",
      message: "Conflict",
    })
    expect(
      extractVendorError({
        response: { status: 503, data: { error: "shop_orders_unavailable" } },
      })
    ).toEqual({
      status: 503,
      code: "shop_orders_unavailable",
      message: null,
    })
    expect(extractVendorError("plain")).toEqual({
      status: null,
      code: null,
      message: "plain",
    })
    expect(extractVendorError(null)).toEqual({
      status: null,
      code: null,
      message: null,
    })
  })

  it("maps list errors", () => {
    expect(getVendorOrdersErrorMessage({ status: 401 })).toBe(
      VENDOR_SESSION_EXPIRED_MESSAGE
    )
    expect(
      getVendorOrdersErrorMessage({
        status: 503,
        code: "shop_orders_unavailable",
      })
    ).toBe(VENDOR_ORDERS_UNAVAILABLE_MESSAGE)
    expect(
      getVendorOrdersErrorMessage({
        response: { status: 503, data: { error: "shop_orders_unavailable" } },
      })
    ).toBe(VENDOR_ORDERS_UNAVAILABLE_MESSAGE)
    expect(getVendorOrdersErrorMessage({ status: 500 })).toBe(
      VENDOR_ORDERS_RETRY_MESSAGE
    )
    expect(getVendorOrdersErrorMessage(new Error("network"))).toBe(
      VENDOR_ORDERS_RETRY_MESSAGE
    )
  })

  it("maps mark-ready errors", () => {
    expect(getMarkReadyErrorMessage({ status: 401 })).toBe(
      VENDOR_SESSION_EXPIRED_MESSAGE
    )
    expect(getMarkReadyErrorMessage({ status: 404 })).toBe(
      MARK_READY_NOT_SYNCED_MESSAGE
    )
    expect(
      getMarkReadyErrorMessage({
        code: "order_not_found",
        response: { status: 404, data: { error: "order_not_found" } },
      })
    ).toBe(MARK_READY_NOT_SYNCED_MESSAGE)
    expect(
      getMarkReadyErrorMessage({
        response: { status: 404, data: { error: "package_not_found" } },
      })
    ).toBe(MARK_READY_NOT_SYNCED_MESSAGE)
    expect(getMarkReadyErrorMessage({ status: 409 })).toBe(
      MARK_READY_NOT_MARKABLE_MESSAGE
    )
    expect(
      getMarkReadyErrorMessage({
        response: { status: 409, data: { error: "package_not_markable" } },
      })
    ).toBe(MARK_READY_NOT_MARKABLE_MESSAGE)
    expect(getMarkReadyErrorMessage({ status: 502 })).toBe(
      MARK_READY_FLEET_UNAVAILABLE_MESSAGE
    )
    expect(
      getMarkReadyErrorMessage({ code: "fleet_unavailable", status: 502 })
    ).toBe(MARK_READY_FLEET_UNAVAILABLE_MESSAGE)
    expect(getMarkReadyErrorMessage({ status: 500 })).toBe(
      MARK_READY_FLEET_UNAVAILABLE_MESSAGE
    )
    expect(getMarkReadyErrorMessage({ status: 400 })).toBe(
      MARK_READY_GENERIC_ERROR_MESSAGE
    )
    expect(getMarkReadyErrorMessage(null)).toBe(
      MARK_READY_GENERIC_ERROR_MESSAGE
    )
  })
})
