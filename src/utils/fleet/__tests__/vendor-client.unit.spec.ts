import { FleetSyncError, postFleetAction, resolveFleetActionUrl } from "../client"
import { fetchVendorPackages, markPackageReady } from "../vendor-client"

const env = {
  SUPABASE_FLEET_SYNC_URL: "",
  SUPABASE_EDGE_FUNCTION_URL:
    "https://project.supabase.co/functions/v1/sync-products",
  SUPABASE_WEBHOOK_SECRET: "secret-value",
  SUPABASE_ANON_KEY: "anon-value",
}

function response(status: number, body: string, ok?: boolean) {
  return {
    status,
    ok: ok ?? (status >= 200 && status < 300),
    text: jest.fn(async () => body),
  } as any
}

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

describe("resolveFleetActionUrl", () => {
  it("appends ?action= to the resolved sync URL", () => {
    expect(resolveFleetActionUrl("vendor-status", env as any)).toBe(
      "https://project.supabase.co/functions/v1/fleet-sync?action=vendor-status"
    )
  })

  it("preserves an existing query string and encodes the action", () => {
    expect(
      resolveFleetActionUrl("mark ready", {
        ...env,
        SUPABASE_FLEET_SYNC_URL: "https://example.com/fleet-sync?foo=bar",
      } as any)
    ).toBe("https://example.com/fleet-sync?foo=bar&action=mark+ready")
  })

  it("trims trailing slashes from the base path", () => {
    expect(
      resolveFleetActionUrl("vendor-status", {
        ...env,
        SUPABASE_FLEET_SYNC_URL: "https://example.com/fleet-sync/",
      } as any)
    ).toBe("https://example.com/fleet-sync?action=vendor-status")
    expect(
      resolveFleetActionUrl("vendor-status", {
        ...env,
        SUPABASE_FLEET_SYNC_URL: "https://example.com/fleet-sync///",
      } as any)
    ).toBe("https://example.com/fleet-sync?action=vendor-status")
  })

  it("replaces an existing action parameter without duplicating it", () => {
    const url = resolveFleetActionUrl("mark-ready", {
      ...env,
      SUPABASE_FLEET_SYNC_URL:
        "https://example.com/fleet-sync/?action=old&foo=bar",
    } as any)
    expect(url).toBe(
      "https://example.com/fleet-sync?action=mark-ready&foo=bar"
    )
    const parsed = new URL(url)
    expect(parsed.searchParams.getAll("action")).toEqual(["mark-ready"])
    expect(parsed.searchParams.get("foo")).toBe("bar")
  })

  it("preserves a fragment while setting action", () => {
    expect(
      resolveFleetActionUrl("mark-ready", {
        ...env,
        SUPABASE_FLEET_SYNC_URL: "https://example.com/fleet-sync/?foo=bar#frag",
      } as any)
    ).toBe("https://example.com/fleet-sync?foo=bar&action=mark-ready#frag")
  })
})

describe("postFleetAction", () => {
  it("POSTs action URL, JSON body and auth + webhook headers", async () => {
    const fetchImpl = jest.fn(async () => response(200, JSON.stringify({ ok: true })))
    const result = await postFleetAction(
      "mark-ready",
      { shop_id: "shop_1", order_id: "order_1" },
      { env: env as any, fetchImpl: fetchImpl as any, sleep: jest.fn(async () => {}) }
    )

    expect(result).toEqual({ ok: true })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as any[]
    expect(url).toBe(
      "https://project.supabase.co/functions/v1/fleet-sync?action=mark-ready"
    )
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer anon-value",
      "x-webhook-secret": "secret-value",
    })
    expect(init.body).toBe(
      JSON.stringify({ shop_id: "shop_1", order_id: "order_1" })
    )
  })

  it("throws missing_secret before fetching when the webhook secret is absent", async () => {
    const fetchImpl = jest.fn()
    await expect(
      postFleetAction(
        "mark-ready",
        {},
        {
          env: { ...env, SUPABASE_WEBHOOK_SECRET: "  " } as any,
          fetchImpl: fetchImpl as any,
        }
      )
    ).rejects.toMatchObject({
      name: "FleetSyncError",
      code: "missing_secret",
      retryable: false,
      status: null,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe("fetchVendorPackages", () => {
  it("calls vendor-status with shop_id/order_ids and default single attempt + 5s timeout", async () => {
    const timeoutSpy = jest.spyOn(AbortSignal, "timeout")
    const fetchImpl = jest.fn(async () =>
      response(
        200,
        JSON.stringify({
          packages: [
            {
              order_id: "order_1",
              shop_id: "shop_1",
              code: "VM-1-A",
              status: "to_pick",
              ready_at: null,
              eta_at: "2026-01-03T00:00:00Z",
            },
          ],
        })
      )
    )
    try {
      const result = await fetchVendorPackages(
        { shopId: "shop_1", orderIds: ["order_1", "order_2"] },
        {
          env: env as any,
          fetchImpl: fetchImpl as any,
          sleep: jest.fn(async () => {}),
          logger: makeLogger(),
        }
      )
      expect(result.packages).toHaveLength(1)
      expect(result.packages[0].code).toBe("VM-1-A")
      expect(timeoutSpy).toHaveBeenCalledWith(5000)

      const [url, init] = fetchImpl.mock.calls[0] as any[]
      expect(url).toContain("action=vendor-status")
      expect(JSON.parse(init.body)).toEqual({
        shop_id: "shop_1",
        order_ids: ["order_1", "order_2"],
      })
    } finally {
      timeoutSpy.mockRestore()
    }
  })

  it("does not retry vendor-status on a 502", async () => {
    const fetchImpl = jest.fn(async () => response(502, "bad gateway"))
    const sleep = jest.fn(async () => {})
    await expect(
      fetchVendorPackages(
        { shopId: "shop_1", orderIds: ["order_1"] },
        {
          env: env as any,
          fetchImpl: fetchImpl as any,
          sleep,
          logger: makeLogger(),
        }
      )
    ).rejects.toMatchObject({
      status: 502,
      code: "http_502",
      retryable: true,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it("rejects malformed package payloads with a non-retryable protocol_error", async () => {
    for (const body of [{}, { packages: null }, { packages: {} }, []]) {
      const fetchImpl = jest.fn(async () =>
        response(200, JSON.stringify(body))
      )
      await expect(
        fetchVendorPackages(
          { shopId: "shop_1", orderIds: ["order_1"] },
          { env: env as any, fetchImpl: fetchImpl as any }
        )
      ).rejects.toMatchObject({
        name: "FleetSyncError",
        code: "protocol_error",
        retryable: false,
      })
    }
  })
})

describe("markPackageReady", () => {
  it("uses mark-ready action with default 2 attempts + 10s timeout and parses response", async () => {
    const timeoutSpy = jest.spyOn(AbortSignal, "timeout")
    const payload = {
      order_id: "order_1",
      shop_id: "shop_1",
      code: "VM-1-A",
      status: "to_pick",
      ready_at: "2026-01-02T00:00:00Z",
      eta_at: "2026-01-03T00:00:00Z",
      already_ready: false,
    }
    const fetchImpl = jest.fn(async () => response(200, JSON.stringify(payload)))
    try {
      const result = await markPackageReady(
        { shopId: "shop_1", orderId: "order_1" },
        { env: env as any, fetchImpl: fetchImpl as any, sleep: jest.fn(async () => {}) }
      )
      expect(result).toEqual(payload)
      expect(timeoutSpy).toHaveBeenCalledWith(10000)
      const [url, init] = fetchImpl.mock.calls[0] as any[]
      expect(url).toContain("action=mark-ready")
      expect(JSON.parse(init.body)).toEqual({
        shop_id: "shop_1",
        order_id: "order_1",
      })
    } finally {
      timeoutSpy.mockRestore()
    }
  })

  it("retries a retryable 502 once then succeeds", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(502, "busy"))
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify({
            order_id: "order_1",
            shop_id: "shop_1",
            code: "VM-1-A",
            status: "to_pick",
            ready_at: "2026-01-02T00:00:00Z",
            eta_at: null,
            already_ready: false,
          })
        )
      )
    const sleep = jest.fn(async () => {})
    const logger = makeLogger()
    const result = await markPackageReady(
      { shopId: "shop_1", orderId: "order_1" },
      {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep,
        logger,
        random: () => 0,
      }
    )
    expect(result.order_id).toBe("order_1")
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledTimes(1)
    expect(allLogs(logger)).toContain("fleet_action_retry")
  })

  it("retries a timeout once then succeeds", async () => {
    const timeoutError: any = new Error("timed out")
    timeoutError.name = "TimeoutError"
    const fetchImpl = jest
      .fn()
      .mockRejectedValueOnce(timeoutError)
      .mockResolvedValueOnce(
        response(
          200,
          JSON.stringify({
            order_id: "order_1",
            shop_id: "shop_1",
            code: "VM-1-A",
            status: "to_pick",
            ready_at: null,
            eta_at: null,
            already_ready: true,
          })
        )
      )
    const sleep = jest.fn(async () => {})
    const result = await markPackageReady(
      { shopId: "shop_1", orderId: "order_1" },
      {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep,
        logger: makeLogger(),
        random: () => 0,
      }
    )
    expect(result.already_ready).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledTimes(1)
  })

  it.each([404, 409])(
    "does not retry non-retryable status %s",
    async (status) => {
      const fetchImpl = jest.fn(async () => response(status, "nope"))
      const sleep = jest.fn(async () => {})
      await expect(
        markPackageReady(
          { shopId: "shop_1", orderId: "order_1" },
          { env: env as any, fetchImpl: fetchImpl as any, sleep, logger: makeLogger() }
        )
      ).rejects.toBeInstanceOf(FleetSyncError)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(sleep).not.toHaveBeenCalled()
    }
  )

  it("rejects malformed non-object mark-ready responses with protocol_error", async () => {
    for (const body of [[], null, "ok", 42]) {
      const fetchImpl = jest.fn(async () =>
        response(200, JSON.stringify(body))
      )
      await expect(
        markPackageReady(
          { shopId: "shop_1", orderId: "order_1" },
          { env: env as any, fetchImpl: fetchImpl as any }
        )
      ).rejects.toMatchObject({
        name: "FleetSyncError",
        code: "protocol_error",
        retryable: false,
      })
    }
  })

  it("rejects malformed mark-ready response fields with protocol_error", async () => {
    const valid = {
      order_id: "order_1",
      shop_id: "shop_1",
      code: "VM-1-A",
      status: "to_pick",
      ready_at: "2026-01-02T00:00:00Z",
      eta_at: null,
      already_ready: false,
    }
    const malformedBodies = [
      {},
      { ...valid, order_id: "" },
      { ...valid, order_id: null },
      { ...valid, code: "" },
      { ...valid, status: 42 },
      { ...valid, status: undefined },
      { ...valid, already_ready: "false" },
      { ...valid, already_ready: undefined },
      { ...valid, ready_at: 123 },
      { ...valid, ready_at: undefined },
      { ...valid, eta_at: {} },
      { ...valid, eta_at: undefined },
      { ...valid, shop_id: 42 },
    ]
    for (const body of malformedBodies) {
      const fetchImpl = jest.fn(async () =>
        response(200, JSON.stringify(body))
      )
      await expect(
        markPackageReady(
          { shopId: "shop_1", orderId: "order_1" },
          { env: env as any, fetchImpl: fetchImpl as any }
        )
      ).rejects.toMatchObject({
        name: "FleetSyncError",
        code: "protocol_error",
        retryable: false,
      })
    }
  })

  it("accepts a mark-ready response without the optional shop_id", async () => {
    const fetchImpl = jest.fn(async () =>
      response(
        200,
        JSON.stringify({
          order_id: "order_1",
          code: "VM-1-A",
          status: "to_pick",
          ready_at: null,
          eta_at: null,
          already_ready: true,
        })
      )
    )
    const result = await markPackageReady(
      { shopId: "shop_1", orderId: "order_1" },
      { env: env as any, fetchImpl: fetchImpl as any }
    )
    expect(result.order_id).toBe("order_1")
    expect(result.already_ready).toBe(true)
  })

  it("never logs payload PII or secrets", async () => {
    const logger = makeLogger()
    const sensitiveOrderId = "buyer@example.com"
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(503, "upstream error for Ada Lovelace +97455551234"))
      .mockResolvedValueOnce(
        response(200, JSON.stringify({ order_id: sensitiveOrderId, shop_id: "shop_1", code: "X", status: "to_pick", ready_at: null, eta_at: null, already_ready: false }))
      )
    await markPackageReady(
      { shopId: "shop_1", orderId: sensitiveOrderId },
      {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep: jest.fn(async () => {}),
        logger,
        random: () => 0,
      }
    )
    const logged = allLogs(logger)
    expect(logged).not.toContain(sensitiveOrderId)
    expect(logged).not.toContain("Ada Lovelace")
    expect(logged).not.toContain("55551234")
    expect(logged).not.toContain("secret-value")
    expect(logged).not.toContain("anon-value")
  })
})
