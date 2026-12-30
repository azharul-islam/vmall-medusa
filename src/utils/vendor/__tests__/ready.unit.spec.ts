import { FleetSyncError } from "../../fleet/client"
import { handleMarkOrderReady } from "../ready"

function makeLogger() {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}

function allLogs(logger: ReturnType<typeof makeLogger>): string {
  return [
    ...logger.info.mock.calls,
    ...logger.warn.mock.calls,
    ...logger.error.mock.calls,
  ]
    .map((call: any[]) => call.join(" "))
    .join("\n")
}

function makeQuery(data: any[] = [{ shop_id: "shop_1", order_id: "order_1" }]) {
  return { graph: jest.fn(async () => ({ data })) }
}

const readyResponse = {
  order_id: "order_1",
  shop_id: "shop_1",
  code: "VM-1001-A",
  status: "to_pick",
  ready_at: "2026-01-02T00:00:00Z",
  eta_at: "2026-01-03T00:00:00Z",
  already_ready: false,
}

describe("handleMarkOrderReady", () => {
  it("checks ownership with shop_id + order_id filters and calls markReady", async () => {
    const query = makeQuery()
    const markReady = jest.fn(async () => ({ ...readyResponse }))
    const logger = makeLogger()

    const result = await handleMarkOrderReady(
      { shopId: "shop_1", orderId: "order_1", query: query as any, logger },
      { markReady: markReady as any }
    )

    expect(query.graph).toHaveBeenCalledWith({
      entity: "shop_order",
      fields: ["shop_id", "order_id"],
      filters: { shop_id: "shop_1", order_id: "order_1" },
    })
    expect(markReady).toHaveBeenCalledWith({
      shopId: "shop_1",
      orderId: "order_1",
    })
    expect(result).toEqual({
      status: 200,
      body: {
        order_id: "order_1",
        already_ready: false,
        package: {
          code: "VM-1001-A",
          status: "to_pick",
          ready_at: "2026-01-02T00:00:00Z",
          eta_at: "2026-01-03T00:00:00Z",
        },
      },
    })
  })

  it("preserves already_ready true and trims/forwards the order id", async () => {
    const query = makeQuery()
    const markReady = jest.fn(async () => ({
      ...readyResponse,
      already_ready: true,
      extra_field: "dropped",
    }))
    const result = await handleMarkOrderReady(
      { shopId: "shop_1", orderId: "  order_1  ", query: query as any },
      { markReady: markReady as any }
    )
    expect(query.graph).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { shop_id: "shop_1", order_id: "order_1" },
      })
    )
    expect(markReady).toHaveBeenCalledWith({
      shopId: "shop_1",
      orderId: "order_1",
    })
    expect(result.status).toBe(200)
    expect((result.body as any).already_ready).toBe(true)
    expect(result.body).not.toHaveProperty("extra_field")
    expect((result.body as any).package).not.toHaveProperty("extra_field")
  })

  it("returns 404 when no link row exists for the shop/order pair", async () => {
    const query = makeQuery([])
    const markReady = jest.fn()
    const result = await handleMarkOrderReady(
      { shopId: "shop_1", orderId: "order_1", query: query as any },
      { markReady: markReady as any }
    )
    expect(result).toEqual({
      status: 404,
      body: { error: "order_not_found" },
    })
    expect(markReady).not.toHaveBeenCalled()
  })

  it("does not allow marking another shop's order (filtered ownership returns no row)", async () => {
    const graph = jest.fn(async ({ filters }: any) => ({
      data:
        filters.shop_id === "shop_2" && filters.order_id === "order_other"
          ? [{ shop_id: "shop_2", order_id: "order_other" }]
          : [],
    }))
    const markReady = jest.fn()
    const result = await handleMarkOrderReady(
      {
        shopId: "shop_1",
        orderId: "order_other",
        query: { graph } as any,
      },
      { markReady: markReady as any }
    )
    expect(result).toEqual({
      status: 404,
      body: { error: "order_not_found" },
    })
    expect(markReady).not.toHaveBeenCalled()
  })

  it("returns 503 when the shop_order link table is missing", async () => {
    for (const error of [
      new Error('relation "marketplace_shop_order_order" does not exist'),
      Object.assign(
        new Error('relation "marketplace_shop_order_order" does not exist'),
        { code: "42P01" }
      ),
    ]) {
      const query = {
        graph: jest.fn(async () => {
          throw error
        }),
      }
      const markReady = jest.fn()
      const result = await handleMarkOrderReady(
        { shopId: "shop_1", orderId: "order_1", query: query as any },
        { markReady: markReady as any }
      )
      expect(result).toEqual({
        status: 503,
        body: { error: "shop_orders_unavailable" },
      })
      expect(markReady).not.toHaveBeenCalled()
    }
  })

  it.each([
    ["empty row", [{}]],
    ["missing order_id", [{ shop_id: "shop_1" }]],
    ["missing shop_id", [{ order_id: "order_1" }]],
    ["other shop", [{ shop_id: "shop_2", order_id: "order_1" }]],
    ["other order", [{ shop_id: "shop_1", order_id: "order_2" }]],
    ["null shop", [{ shop_id: null, order_id: "order_1" }]],
    ["null order", [{ shop_id: "shop_1", order_id: null }]],
  ])(
    "fails closed to 404 when the link row does not strictly match (%s)",
    async (_label, data) => {
      const query = makeQuery(data)
      const markReady = jest.fn()
      const result = await handleMarkOrderReady(
        { shopId: "shop_1", orderId: "order_1", query: query as any },
        { markReady: markReady as any }
      )
      expect(result).toEqual({
        status: 404,
        body: { error: "order_not_found" },
      })
      expect(markReady).not.toHaveBeenCalled()
    }
  )

  it.each([
    [undefined, 403, "shop_not_found"],
    [null, 403, "shop_not_found"],
    ["", 403, "shop_not_found"],
    ["   ", 403, "shop_not_found"],
    [42, 403, "shop_not_found"],
    ["s".repeat(129), 403, "shop_not_found"],
  ])(
    "rejects missing/invalid shop id %p",
    async (shopId, expectedStatus, expectedError) => {
      const query = makeQuery()
      const markReady = jest.fn()
      const result = await handleMarkOrderReady(
        {
          shopId: shopId as any,
          orderId: "order_1",
          query: query as any,
        },
        { markReady: markReady as any }
      )
      expect(result).toEqual({
        status: expectedStatus,
        body: { error: expectedError },
      })
      expect(query.graph).not.toHaveBeenCalled()
      expect(markReady).not.toHaveBeenCalled()
    }
  )

  it("trims the shop id before lookup and markReady", async () => {
    const query = makeQuery([{ shop_id: "shop_1", order_id: "order_1" }])
    const markReady = jest.fn(async () => ({ ...readyResponse }))
    const result = await handleMarkOrderReady(
      { shopId: "  shop_1  ", orderId: "order_1", query: query as any },
      { markReady: markReady as any }
    )
    expect(result.status).toBe(200)
    expect(query.graph).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: { shop_id: "shop_1", order_id: "order_1" },
      })
    )
    expect(markReady).toHaveBeenCalledWith({
      shopId: "shop_1",
      orderId: "order_1",
    })
  })

  it("returns 500 when the ownership query fails for another reason", async () => {
    const query = {
      graph: jest.fn(async () => {
        throw Object.assign(new Error("db down"), { code: "08006" })
      }),
    }
    const markReady = jest.fn()
    const logger = makeLogger()
    const result = await handleMarkOrderReady(
      { shopId: "shop_1", orderId: "order_1", query: query as any, logger },
      { markReady: markReady as any }
    )
    expect(result).toEqual({
      status: 500,
      body: { error: "order_lookup_failed" },
    })
    expect(markReady).not.toHaveBeenCalled()
    expect(allLogs(logger)).toContain("08006")
  })

  it.each([
    [undefined, "   "],
    [undefined, ""],
    [undefined, "x".repeat(129)],
  ])("returns 400 for invalid order id %p", async (_shop, orderId) => {
    const query = makeQuery()
    const markReady = jest.fn()
    const result = await handleMarkOrderReady(
      { shopId: "shop_1", orderId: orderId as any, query: query as any },
      { markReady: markReady as any }
    )
    expect(result).toEqual({
      status: 400,
      body: { error: "invalid_order_id" },
    })
    expect(query.graph).not.toHaveBeenCalled()
    expect(markReady).not.toHaveBeenCalled()
  })

  it("accepts a 128-char order id", async () => {
    const orderId = "a".repeat(128)
    const query = makeQuery([{ shop_id: "shop_1", order_id: orderId }])
    const markReady = jest.fn(async () => ({
      ...readyResponse,
      order_id: orderId,
    }))
    const result = await handleMarkOrderReady(
      { shopId: "shop_1", orderId, query: query as any },
      { markReady: markReady as any }
    )
    expect(result.status).toBe(200)
  })

  it.each([
    ["empty object", {}],
    ["null", null],
    ["missing order_id", { ...readyResponse, order_id: undefined }],
    ["blank code", { ...readyResponse, code: "  " }],
    ["wrong status type", { ...readyResponse, status: 42 }],
    ["wrong already_ready type", { ...readyResponse, already_ready: "false" }],
    ["missing already_ready", { ...readyResponse, already_ready: undefined }],
    ["missing ready_at", { ...readyResponse, ready_at: undefined }],
    ["wrong eta_at type", { ...readyResponse, eta_at: 123 }],
  ])(
    "rejects malformed markReady success responses (%s) with 502",
    async (_label, malformed) => {
      const query = makeQuery()
      const logger = makeLogger()
      const markReady = jest.fn(async () => malformed as any)
      const result = await handleMarkOrderReady(
        { shopId: "shop_1", orderId: "order_1", query: query as any, logger },
        { markReady: markReady as any }
      )
      expect(result).toEqual({
        status: 502,
        body: { error: "fleet_unavailable" },
      })
      const logged = allLogs(logger)
      expect(logged).toContain("vendor_fleet_ready_invalid_response")
      expect(logged).toContain("order_id=order_1")
    }
  )

  describe("bridge error mapping", () => {
    it.each([
      [404, "http_404", 404, "package_not_found"],
      [409, "http_409", 409, "package_not_markable"],
      [422, "http_422", 502, "fleet_unavailable"],
      [401, "http_401", 502, "fleet_unavailable"],
      [403, "http_403", 502, "fleet_unavailable"],
      [500, "http_500", 502, "fleet_unavailable"],
      [502, "http_502", 502, "fleet_unavailable"],
      [503, "http_503", 502, "fleet_unavailable"],
      [504, "http_504", 502, "fleet_unavailable"],
    ])(
      "maps upstream status %s to HTTP %s",
      async (upstreamStatus, code, expectedStatus, expectedError) => {
        const query = makeQuery()
        const logger = makeLogger()
        const markReady = jest.fn(async () => {
          throw new FleetSyncError("upstream failure", {
            status: upstreamStatus,
            code,
            retryable: true,
          })
        })
        const result = await handleMarkOrderReady(
          { shopId: "shop_1", orderId: "order_1", query: query as any, logger },
          { markReady: markReady as any }
        )
        expect(result).toEqual({
          status: expectedStatus,
          body: { error: expectedError },
        })
        const logged = allLogs(logger)
        expect(logged).toContain("vendor_fleet_ready_failed")
        expect(logged).toContain("order_id=order_1")
        expect(logged).toContain(`status=${upstreamStatus}`)
        expect(logged).toContain(`code=${code}`)
      }
    )

    it.each([
      ["timeout", "timeout"],
      ["network_error", "network_error"],
      ["missing_secret", "missing_secret"],
      ["protocol_error", "protocol_error"],
      ["invalid_json", "invalid_json"],
    ])(
      "maps %s to 502 fleet_unavailable",
      async (code, expectedCode) => {
        const query = makeQuery()
        const logger = makeLogger()
        const markReady = jest.fn(async () => {
          throw new FleetSyncError("failure", {
            status: null,
            code,
            retryable: code !== "missing_secret" && code !== "protocol_error" && code !== "invalid_json",
          })
        })
        const result = await handleMarkOrderReady(
          { shopId: "shop_1", orderId: "order_1", query: query as any, logger },
          { markReady: markReady as any }
        )
        expect(result).toEqual({
          status: 502,
          body: { error: "fleet_unavailable" },
        })
        const logged = allLogs(logger)
        expect(logged).toContain("vendor_fleet_ready_failed")
        expect(logged).toContain("status=none")
        expect(logged).toContain(`code=${expectedCode}`)
      }
    )

    it("maps unexpected thrown errors to 502 without leaking message/details", async () => {
      const query = makeQuery()
      const logger = makeLogger()
      const markReady = jest.fn(async () => {
        throw Object.assign(
          new Error("buyer@example.com Ada Lovelace +97455551234 1 Main St"),
          { status: 418, code: "teapot" }
        )
      })
      const result = await handleMarkOrderReady(
        { shopId: "shop_1", orderId: "order_1", query: query as any, logger },
        { markReady: markReady as any }
      )
      expect(result).toEqual({
        status: 502,
        body: { error: "fleet_unavailable" },
      })
      const logged = allLogs(logger)
      expect(logged).toContain("vendor_fleet_ready_failed")
      expect(logged).toContain("order_id=order_1")
      expect(logged).toContain("status=418")
      expect(logged).toContain("code=teapot")
      expect(logged).not.toContain("buyer@example.com")
      expect(logged).not.toContain("Ada Lovelace")
      expect(logged).not.toContain("55551234")
      expect(logged).not.toContain("1 Main St")
    })
  })

  it("logs no PII from upstream error details or response bodies", async () => {
    const query = makeQuery()
    const logger = makeLogger()
    const markReady = jest.fn(async () => {
      throw new FleetSyncError(
        "Fleet action failed with status 502 (http_502): buyer@example.com Ada Lovelace +97455551234",
        {
          status: 502,
          code: "http_502",
          retryable: true,
          detail: "buyer@example.com Ada Lovelace +97455551234 Street 1",
        }
      )
    })
    await handleMarkOrderReady(
      { shopId: "shop_1", orderId: "order_1", query: query as any, logger },
      { markReady: markReady as any }
    )
    const logged = allLogs(logger)
    expect(logged).toContain("vendor_fleet_ready_failed")
    expect(logged).not.toContain("buyer@example.com")
    expect(logged).not.toContain("Ada Lovelace")
    expect(logged).not.toContain("55551234")
    expect(logged).not.toContain("Street 1")
  })
})
