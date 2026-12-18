import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiKey } from "../../brands"
import { getDakboardClient, initializeDakboardClient } from "../dakboard-client"

describe("dakboard-client", () => {
  beforeEach(() => {
    initializeDakboardClient(ApiKey("test-api-key"))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should initialize and return a client", () => {
    const clientOption = getDakboardClient()
    expect(clientOption.isSome()).toBe(true)
    const client = clientOption.orThrow()
    expect(client.listScreens).toBeTypeOf("function")
    expect(client.getScreen).toBeTypeOf("function")
    expect(client.updateScreen).toBeTypeOf("function")
    expect(client.listBlocks).toBeTypeOf("function")
    expect(client.getBlock).toBeTypeOf("function")
    expect(client.updateBlock).toBeTypeOf("function")
    expect(client.listLoops).toBeTypeOf("function")
    expect(client.getLoop).toBeTypeOf("function")
    expect(client.listDevices).toBeTypeOf("function")
    expect(client.getDevice).toBeTypeOf("function")
    expect(client.updateDevice).toBeTypeOf("function")
    expect(client.listMetrics).toBeTypeOf("function")
    expect(client.getMetric).toBeTypeOf("function")
    expect(client.createMetricDataPoints).toBeTypeOf("function")
    expect(client.deleteMetric).toBeTypeOf("function")
    expect(client.deleteMetricDataPoints).toBeTypeOf("function")
  })

  it("should return Right on successful API response", async () => {
    const mockScreens = [
      { id: "1", name: "Test Screen", is_default: 1, created_at: "2024-01-01", updated_at: "2024-01-01" },
    ]

    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(mockScreens), { status: 200 }))

    const client = getDakboardClient().orThrow()
    const result = await client.listScreens()

    expect(
      result.fold(
        () => null,
        (screens) => screens,
      ),
    ).toEqual(mockScreens)
  })

  it("should return Left on HTTP error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("Not Found", { status: 404, statusText: "Not Found" }))

    const client = getDakboardClient().orThrow()
    const result = await client.listScreens()

    expect(
      result.fold(
        (error) => error.type,
        () => null,
      ),
    ).toBe("api")
  })

  it("should return Left on network error", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Connection refused"))

    const client = getDakboardClient().orThrow()
    const result = await client.listScreens()

    expect(
      result.fold(
        (error) => error.type,
        () => null,
      ),
    ).toBe("network")
  })

  it("should return Left on invalid JSON response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not json {{{", { status: 200 }))

    const client = getDakboardClient().orThrow()
    const result = await client.listScreens()

    expect(
      result.fold(
        (error) => error.type,
        () => null,
      ),
    ).toBe("parse")
  })

  it("should handle empty response body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 200 }))

    const client = getDakboardClient().orThrow()
    const result = await client.listScreens()

    expect(
      result.fold(
        () => false,
        () => true,
      ),
    ).toBe(true)
  })

  it("should send form-encoded body for PUT requests", async () => {
    const mockScreen = { id: "1", name: "Updated", is_default: 0, created_at: "2024-01-01", updated_at: "2024-01-02" }

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(mockScreen), { status: 200 }))

    const client = getDakboardClient().orThrow()
    const { ScreenId } = await import("../../brands")
    await client.updateScreen(ScreenId("1"), { name: "Updated" })

    const [, options] = fetchSpy.mock.calls[0]
    expect(options?.method).toBe("PUT")
    expect((options?.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded")
    expect(options?.body).toContain("name=Updated")
  })

  it("sends metric data points as a bare JSON array, as DAKboard's API takes them", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]", { status: 201 }))

    const client = getDakboardClient().orThrow()
    const { MetricName } = await import("../../brands")
    const points = [{ value: 72, timestamp: "2026-12-17 10:00:00", expires: 1798761600 }, { value: "ok" }]
    await client.createMetricDataPoints(MetricName("temperature"), points)

    const [url, options] = fetchSpy.mock.calls[0]
    expect(String(url)).toContain("/metrics/temperature?")
    expect(options?.method).toBe("POST")
    expect((options?.headers as Record<string, string>)["Content-Type"]).toBe("application/json")
    expect(JSON.parse(String(options?.body))).toEqual(points)
    expect(String(options?.body)).not.toContain("[object Object]")
  })

  it("encodes a metric name in the path", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]", { status: 200 }))

    const client = getDakboardClient().orThrow()
    const { MetricName } = await import("../../brands")
    await client.getMetric(MetricName("My Metrics?#1"))

    const [url] = fetchSpy.mock.calls[0]
    expect(String(url)).toContain("/metrics/My%20Metrics%3F%231?api_key=")
  })

  it("sends a JSON Content-Type on DELETE even with no body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 200 }))

    const client = getDakboardClient().orThrow()
    const { MetricName } = await import("../../brands")
    await client.deleteMetric(MetricName("temperature"))
    await client.deleteMetricDataPoints(MetricName("temperature"), { timestamp: 1672531260 })

    const [[, whole], [, one]] = fetchSpy.mock.calls
    expect(whole?.method).toBe("DELETE")
    expect((whole?.headers as Record<string, string>)["Content-Type"]).toBe("application/json")
    expect(whole?.body).toBeUndefined()
    expect((one?.headers as Record<string, string>)["Content-Type"]).toBe("application/json")
    expect(JSON.parse(String(one?.body))).toEqual({ timestamp: 1672531260 })
  })

  it("refuses to form-encode an object rather than send [object Object]", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }))

    const client = getDakboardClient().orThrow()
    const { ScreenId } = await import("../../brands")
    const result = await client.updateScreen(ScreenId("1"), { name: { nested: true } } as never)

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(
      result.fold(
        (error) => error.message,
        () => "",
      ),
    ).toContain("name is an object")
  })

  it("should include api_key as query parameter", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("[]", { status: 200 }))

    const client = getDakboardClient().orThrow()
    await client.listScreens()

    const [url] = fetchSpy.mock.calls[0]
    expect(url).toContain("api_key=test-api-key")
  })

  it("client object should be frozen", () => {
    const client = getDakboardClient().orThrow()
    expect(Object.isFrozen(client)).toBe(true)
  })
})
