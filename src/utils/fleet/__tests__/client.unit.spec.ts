import {
  FleetSyncError,
  postFleetSync,
  resolveFleetSyncUrl,
} from "../client"

const env = {
  SUPABASE_FLEET_SYNC_URL: "",
  SUPABASE_EDGE_FUNCTION_URL: "https://project.supabase.co/functions/v1/sync-products",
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

const payload: any = {
  order_id: "order_1",
  order_display_id: "101",
  currency_code: "qar",
  policy_name: null,
  shop_groups: [],
  dropoff: {
    name: "Ada Lovelace",
    phone: "+97455551234",
    address: "1 Main St",
    area: "Doha",
    notes: null,
    lat: 25.28,
    lng: 51.53,
  },
}

describe("resolveFleetSyncUrl", () => {
  it("uses SUPABASE_FLEET_SYNC_URL when set", () => {
    expect(
      resolveFleetSyncUrl({
        ...env,
        SUPABASE_FLEET_SYNC_URL: " https://custom.example.com/fleet-sync ",
      } as any)
    ).toBe("https://custom.example.com/fleet-sync")
  })

  it("replaces trailing /sync-products in SUPABASE_EDGE_FUNCTION_URL", () => {
    expect(resolveFleetSyncUrl(env as any)).toBe(
      "https://project.supabase.co/functions/v1/fleet-sync"
    )
  })

  it("falls back to the default project fleet-sync URL", () => {
    expect(resolveFleetSyncUrl({} as any)).toBe(
      "https://gihholkkldiwqnlnjwab.supabase.co/functions/v1/fleet-sync"
    )
  })
})

describe("postFleetSync", () => {
  it("throws a non-retryable error before fetch when the webhook secret is missing", async () => {
    const fetchImpl = jest.fn()
    const sleep = jest.fn()
    await expect(
      postFleetSync(payload, {
        env: { ...env, SUPABASE_WEBHOOK_SECRET: "  " } as any,
        fetchImpl: fetchImpl as any,
        sleep,
      })
    ).rejects.toMatchObject({
      name: "FleetSyncError",
      code: "missing_secret",
      retryable: false,
      status: null,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(sleep).not.toHaveBeenCalled()
  })

  it("sends POST JSON with auth + webhook headers, body and timeout signal", async () => {
    const fetchImpl = jest.fn(async () =>
      response(200, JSON.stringify({ created: true, id: "fleet_1" }))
    )
    const sleep = jest.fn(async () => {})
    const result = await postFleetSync(payload, {
      env: env as any,
      fetchImpl: fetchImpl as any,
      sleep,
      logger: makeLogger(),
    })

    expect(result).toEqual({ created: true, id: "fleet_1" })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as any[]
    expect(url).toBe("https://project.supabase.co/functions/v1/fleet-sync")
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer anon-value",
      "x-webhook-secret": "secret-value",
    })
    expect(init.body).toBe(JSON.stringify(payload))
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it("warns once per logger when the anon key is absent and omits the Authorization header", async () => {
    const logger = makeLogger()
    const fetchImpl = jest.fn(async () => response(200, "{}"))
    const opts = {
      env: { ...env, SUPABASE_ANON_KEY: "" } as any,
      fetchImpl: fetchImpl as any,
      sleep: jest.fn(async () => {}),
      logger,
    }
    await postFleetSync(payload, opts)
    await postFleetSync(payload, opts)

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0][0]).toContain("anon")
    const init = (fetchImpl.mock.calls[0] as any[])[1]
    expect(init.headers.Authorization).toBeUndefined()
    expect(init.headers["x-webhook-secret"]).toBe("secret-value")
  })

  it("does not log payload PII or the webhook secret", async () => {
    const logger = makeLogger()
    const fetchImpl = jest.fn(async () => response(503, "upstream down"))
    await expect(
      postFleetSync(payload, {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep: jest.fn(async () => {}),
        logger,
        maxAttempts: 2,
        random: () => 0,
      })
    ).rejects.toBeInstanceOf(FleetSyncError)

    const logged = [
      ...logger.info.mock.calls,
      ...logger.warn.mock.calls,
      ...logger.error.mock.calls,
    ]
      .map((c: any[]) => c.join(" "))
      .join("\n")
    expect(logged).not.toContain("Ada Lovelace")
    expect(logged).not.toContain("55551234")
    expect(logged).not.toContain("1 Main St")
    expect(logged).not.toContain("secret-value")
  })

  it("retries retryable statuses with exponential backoff and jitter", async () => {
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(response(503, "busy"))
      .mockResolvedValueOnce(response(429, "slow down"))
      .mockResolvedValueOnce(response(200, JSON.stringify({ created: true })))
    const sleeps: number[] = []
    const logger = makeLogger()

    const result = await postFleetSync(payload, {
      env: env as any,
      fetchImpl: fetchImpl as any,
      sleep: async (ms: number) => {
        sleeps.push(ms)
      },
      logger,
      random: () => 0.5,
    })

    expect(result).toEqual({ created: true })
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(sleeps).toEqual([300, 500])
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it("gives up after 4 attempts on persistent retryable status", async () => {
    const fetchImpl = jest.fn(async () => response(502, "bad gateway"))
    const sleeps: number[] = []
    const logger = makeLogger()

    await expect(
      postFleetSync(payload, {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep: async (ms: number) => {
          sleeps.push(ms)
        },
        logger,
        random: () => 0,
      })
    ).rejects.toMatchObject({
      status: 502,
      code: "http_502",
      retryable: true,
      detail: "bad gateway",
    })

    expect(fetchImpl).toHaveBeenCalledTimes(4)
    expect(sleeps).toEqual([200, 400, 800])
  })

  it.each([400, 401, 403, 404, 405, 409, 422, 500])(
    "does not retry status %s",
    async (status) => {
      const fetchImpl = jest.fn(async () => response(status, "nope"))
      const sleep = jest.fn(async () => {})
      await expect(
        postFleetSync(payload, {
          env: env as any,
          fetchImpl: fetchImpl as any,
          sleep,
          logger: makeLogger(),
        })
      ).rejects.toMatchObject({
        status,
        code: `http_${status}`,
        retryable: false,
        detail: "nope",
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(sleep).not.toHaveBeenCalled()
    }
  )

  it("retries network and timeout errors, then succeeds", async () => {
    const timeoutError: any = new Error("timed out")
    timeoutError.name = "TimeoutError"
    const fetchImpl = jest
      .fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockRejectedValueOnce(timeoutError)
      .mockResolvedValueOnce(response(200, "{}"))
    const sleeps: number[] = []
    const logger = makeLogger()

    await postFleetSync(payload, {
      env: env as any,
      fetchImpl: fetchImpl as any,
      sleep: async (ms: number) => {
        sleeps.push(ms)
      },
      logger,
      random: () => 0,
    })

    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(sleeps).toEqual([200, 400])
    const messages = logger.warn.mock.calls.map((c: any[]) => c[0]).join("\n")
    expect(messages).toContain("code=network_error")
    expect(messages).toContain("code=timeout")
  })

  it("throws retryable network error after max attempts", async () => {
    const fetchImpl = jest.fn(async () => {
      throw new TypeError("fetch failed")
    })
    await expect(
      postFleetSync(payload, {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep: jest.fn(async () => {}),
        maxAttempts: 2,
        random: () => 0,
      })
    ).rejects.toMatchObject({
      code: "network_error",
      retryable: true,
      status: null,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it("treats invalid 2xx JSON as non-retryable protocol error", async () => {
    const fetchImpl = jest.fn(async () => response(200, "not-json"))
    const sleep = jest.fn(async () => {})
    await expect(
      postFleetSync(payload, {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep,
        logger: makeLogger(),
      })
    ).rejects.toMatchObject({
      status: 200,
      code: "invalid_json",
      retryable: false,
      detail: "not-json",
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it("truncates body excerpts to a bounded length", async () => {
    const body = "x".repeat(1000)
    const fetchImpl = jest.fn(async () => response(422, body))
    try {
      await postFleetSync(payload, {
        env: env as any,
        fetchImpl: fetchImpl as any,
        sleep: jest.fn(async () => {}),
        logger: makeLogger(),
      })
      throw new Error("should have thrown")
    } catch (err: any) {
      expect(err).toBeInstanceOf(FleetSyncError)
      expect(err.detail?.length).toBeLessThanOrEqual(303)
      expect(err.detail?.endsWith("...")).toBe(true)
      expect(err.message.length).toBeLessThan(body.length)
    }
  })
})
