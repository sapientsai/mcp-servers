import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Tool = { name: string; execute: (args: Record<string, string>) => Promise<string> }

const tools = new Map<string, Tool>()

vi.mock("somamcp/node", () => ({
  createServer: () => ({ addTool: (tool: Tool) => tools.set(tool.name, tool) }),
}))

const fetchMock = vi.fn<typeof fetch>()

// index.ts reads the API key once, when it loads.
const load = async (apiKey: string) => {
  vi.resetModules()
  tools.clear()
  vi.stubEnv("USPTO_API_KEY", apiKey)
  await import("../src/index.js")
}

const call = (name: string, args: Record<string, string>) => tools.get(name)!.execute(args)

const SERIAL = { serialNumber: "97123456" }
const REGISTRATION = { registrationNumber: "7654321" }
const CD = "https://tsdrapi.uspto.gov/ts/cd"

const LOOKUPS = [
  ["trademark_search_by_serial", { ...SERIAL, format: "json" }, "Error fetching trademark data: "],
  ["trademark_status", SERIAL, "Error fetching trademark status: "],
  [
    "trademark_search_by_registration",
    { ...REGISTRATION, format: "json" },
    "Error fetching trademark data by registration number: ",
  ],
] as const

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("without an API key", () => {
  it.each([
    "trademark_search_by_serial",
    "trademark_status",
    "trademark_image",
    "trademark_documents",
    "trademark_search_by_registration",
  ])("%s says so and sends nothing", async (name) => {
    await load("")
    expect(await call(name, { ...SERIAL, ...REGISTRATION, format: "json" })).toMatch(
      /^❌ USPTO API key not configured\. Please set the USPTO_API_KEY/,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("with an API key", () => {
  beforeEach(() => load("test-key"))

  it.each([
    ["trademark_search_by_serial", SERIAL, "sn97123456"],
    ["trademark_search_by_registration", REGISTRATION, "rn7654321"],
  ])("%s returns the record as indented JSON or as the XML it got", async (name, args, path) => {
    fetchMock.mockResolvedValueOnce(Response.json({ mark: "TEST" }))
    expect(await call(name, { ...args, format: "json" })).toBe('{\n  "mark": "TEST"\n}')

    fetchMock.mockResolvedValueOnce(new Response("<mark>TEST</mark>"))
    expect(await call(name, { ...args, format: "xml" })).toBe("<mark>TEST</mark>")

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${CD}/casestatus/${path}/info.json`,
      `${CD}/casestatus/${path}/info.xml`,
    ])
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ "USPTO-API-KEY": "test-key" })
  })

  it("trademark_status reads the page title", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html><TITLE>ACME</TITLE></html>"))
    const report = await call("trademark_status", SERIAL)
    expect(report).toContain("Trademark Status Report for Serial Number: 97123456\n\nTitle: ACME\n\n")
    expect(report).toContain(`${CD}/casestatus/sn97123456/content`)

    fetchMock.mockResolvedValueOnce(new Response("<html></html>"))
    expect(await call("trademark_status", SERIAL)).toContain("Title: No title found")
  })

  it.each(LOOKUPS)("%s explains each kind of failure", async (name, args, prefix) => {
    fetchMock.mockResolvedValueOnce(new Response("gone", { status: 404, statusText: "Not Found" }))
    expect(await call(name, args)).toBe(`${prefix}USPTO API returned 404: Not Found. Error: gone`)

    fetchMock.mockResolvedValueOnce(new Response("You need to register for an API key", { status: 401 }))
    const rejected = await call(name, args)
    expect(rejected.startsWith(`${prefix}🔑 USPTO API Authentication Issue\n\nThe USPTO TSDR API`)).toBe(true)
    expect(rejected.endsWith("**Alternative**: Try bulk data download endpoints if available.")).toBe(true)

    fetchMock.mockRejectedValueOnce(new Error("offline"))
    expect(await call(name, args)).toBe(`${prefix}offline`)

    fetchMock.mockRejectedValueOnce("not an Error")
    expect(await call(name, args)).toBe(`${prefix}not an Error`)
  })

  it("reports a body that isn't the JSON it should be", async () => {
    fetchMock.mockResolvedValueOnce(new Response("<html>"))
    expect(await call("trademark_search_by_serial", { ...SERIAL, format: "json" })).toMatch(
      /^Error fetching trademark data: Unexpected token/,
    )
  })

  it("trademark_image checks that the image exists", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null))
    expect(await call("trademark_image", SERIAL)).toBe(
      `Trademark image URL for serial number 97123456: ${CD}/rawImage/97123456\n\nYou can view this image by opening the URL in a web browser.`,
    )
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("HEAD")

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }))
    expect(await call("trademark_image", SERIAL)).toBe("No image found for trademark serial number: 97123456")

    fetchMock.mockRejectedValueOnce(new Error("offline"))
    expect(await call("trademark_image", SERIAL)).toBe("Error retrieving trademark image: offline")
  })

  it("trademark_documents builds the link without a request", async () => {
    expect(await call("trademark_documents", SERIAL)).toContain(
      `Document bundle URL for trademark serial number 97123456: ${CD}/casedocs/bundle.pdf?sn=97123456\n\n`,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
