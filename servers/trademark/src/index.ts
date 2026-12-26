import type { Either, Option } from "functype"
import { Left, None, Right, Some, tryCatchAsync } from "functype"
import { createServer } from "somamcp/node"
import { z } from "zod"

declare const __VERSION__: string
const VERSION = (typeof __VERSION__ !== "undefined" ? __VERSION__ : "0.0.0-dev") as `${number}.${number}.${number}`

// somamcp serves GET /health on the HTTP transport by default.
const server = createServer({
  name: "trademark-mcp-server",
  version: VERSION,
  instructions: `
This MCP server provides tools for searching and retrieving USPTO trademark information using the TSDR API.

Available tools:
- trademark_search_by_serial: Search for trademarks by 8-digit serial number
- trademark_search_by_registration: Search for trademarks by 7-8 digit registration number  
- trademark_status: Get detailed status information for a specific trademark
- trademark_image: Retrieve trademark image URLs
- trademark_documents: Get document bundle URLs for a trademark

The server uses the USPTO TSDR (Trademark Status & Document Retrieval) API to provide real-time trademark data.
Rate limits: 60 requests per minute for general API calls, 4 requests per minute for PDF/ZIP downloads.

IMPORTANT: An API key is required to access the USPTO TSDR API (since October 2020).
Set the USPTO_API_KEY environment variable with your API key from https://account.uspto.gov/api-manager/
`,
})

// Base TSDR API URL
const TSDR_BASE_URL = "https://tsdrapi.uspto.gov/ts/cd"

// API Key for USPTO TSDR API (required since October 2020)
const API_KEY = process.env.USPTO_API_KEY

// Helper function to get headers with API key
function getHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": `trademark-mcp-server/${VERSION}`,
  }

  if (API_KEY) {
    headers["USPTO-API-KEY"] = API_KEY
  }

  return headers
}

// Why no request can be made, or None when an API key is configured
const checkApiKey = (): Option<string> =>
  API_KEY
    ? None()
    : Some(
        "❌ USPTO API key not configured. Please set the USPTO_API_KEY environment variable with your API key from https://account.uspto.gov/api-manager/",
      )

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const describeFailure = (response: Response, errorText: string): string =>
  errorText.includes("need to register for an API key")
    ? `🔑 USPTO API Authentication Issue

The USPTO TSDR API is rejecting our API key. This could be due to:

1. **API Key Activation Delay**: New keys may need 24-48 hours to activate
2. **Endpoint Restrictions**: Individual record endpoints may be temporarily disabled
3. **Authentication Method**: The API might require a different authentication format

**Next Steps**:
• Contact USPTO support: APIhelp@uspto.gov 
• Include your API key and this error message
• Ask specifically about individual record endpoint access

**Alternative**: Try bulk data download endpoints if available.`
    : `USPTO API returned ${response.status}: ${response.statusText}. Error: ${errorText}`

// Fetches a TSDR page and reads its body, or says why it couldn't
const fetchTsdr = async (
  url: string,
  read: (response: Response) => Promise<string>,
): Promise<Either<string, string>> => {
  const result = await tryCatchAsync<string, Either<string, string>>(async () => {
    const response = await fetch(url, { headers: getHeaders() })
    return response.ok ? Right(await read(response)) : Left(describeFailure(response, await response.text()))
  }, errorMessage)
  return result.flatMap((outcome) => outcome)
}

// The case status record at `path`, as indented JSON or as the XML that TSDR sent
const fetchRecord = (path: string, format: "json" | "xml"): Promise<Either<string, string>> =>
  fetchTsdr(`${TSDR_BASE_URL}/casestatus/${path}/info.${format}`, async (response) =>
    format === "json" ? JSON.stringify(await response.json(), null, 2) : response.text(),
  )

// Trademark search by serial number
server.addTool({
  name: "trademark_search_by_serial",
  description: "Search for trademark information using a serial number",
  parameters: z.object({
    serialNumber: z.string().min(8).max(8).describe("8-digit trademark serial number"),
    format: z.enum(["json", "xml"]).default("json").describe("Response format"),
  }),
  annotations: {
    title: "Trademark Search by Serial Number",
    readOnlyHint: true,
    openWorldHint: true,
  },
  execute: (args) =>
    checkApiKey().fold(
      async () =>
        (await fetchRecord(`sn${args.serialNumber}`, args.format)).fold(
          (reason) => `Error fetching trademark data: ${reason}`,
          (record) => record,
        ),
      (missing) => Promise.resolve(missing),
    ),
})

// Trademark status lookup
server.addTool({
  name: "trademark_status",
  description: "Get comprehensive status information for a trademark by serial number",
  parameters: z.object({
    serialNumber: z.string().min(8).max(8).describe("8-digit trademark serial number"),
  }),
  annotations: {
    title: "Trademark Status Lookup",
    readOnlyHint: true,
    openWorldHint: true,
  },
  execute: (args) =>
    checkApiKey().fold(
      async () => {
        const url = `${TSDR_BASE_URL}/casestatus/sn${args.serialNumber}/content`
        const page = await fetchTsdr(url, (response) => response.text())
        return page.fold(
          (reason) => `Error fetching trademark status: ${reason}`,
          (htmlContent) => {
            // Extract key information from HTML (basic parsing)
            const title = /<title>(.*?)<\/title>/i.exec(htmlContent)?.[1] ?? "No title found"
            return `Trademark Status Report for Serial Number: ${args.serialNumber}\n\nTitle: ${title}\n\nFull HTML content available at: ${url}\n\nNote: This tool returns the HTML content from the USPTO. For structured data, use trademark_search_by_serial instead.`
          },
        )
      },
      (missing) => Promise.resolve(missing),
    ),
})

// Trademark image retrieval
server.addTool({
  name: "trademark_image",
  description: "Get the image URL for a trademark by serial number",
  parameters: z.object({
    serialNumber: z.string().min(8).max(8).describe("8-digit trademark serial number"),
  }),
  annotations: {
    title: "Trademark Image Retrieval",
    readOnlyHint: true,
    openWorldHint: true,
  },
  execute: (args) =>
    checkApiKey().fold(
      async () => {
        const imageUrl = `${TSDR_BASE_URL}/rawImage/${args.serialNumber}`
        // Test if the image exists by making a HEAD request
        const response = await tryCatchAsync(
          () => fetch(imageUrl, { method: "HEAD", headers: getHeaders() }),
          errorMessage,
        )
        return response.fold(
          (reason) => `Error retrieving trademark image: ${reason}`,
          ({ ok }) =>
            ok
              ? `Trademark image URL for serial number ${args.serialNumber}: ${imageUrl}\n\nYou can view this image by opening the URL in a web browser.`
              : `No image found for trademark serial number: ${args.serialNumber}`,
        )
      },
      (missing) => Promise.resolve(missing),
    ),
})

// Trademark documents bundle
server.addTool({
  name: "trademark_documents",
  description: "Get the document bundle URL for a trademark by serial number",
  parameters: z.object({
    serialNumber: z.string().min(8).max(8).describe("8-digit trademark serial number"),
  }),
  annotations: {
    title: "Trademark Documents Bundle",
    readOnlyHint: true,
    openWorldHint: true,
  },
  execute: (args) =>
    Promise.resolve(
      checkApiKey().getOrElse(() => {
        const documentsUrl = `${TSDR_BASE_URL}/casedocs/bundle.pdf?sn=${args.serialNumber}`
        return `Document bundle URL for trademark serial number ${args.serialNumber}: ${documentsUrl}\n\nThis URL provides a PDF containing all documents related to this trademark application.\n\nNote: Document downloads are rate-limited to 4 requests per minute per API key.`
      }),
    ),
})

// Advanced trademark search by registration number
server.addTool({
  name: "trademark_search_by_registration",
  description: "Search for trademark information using a registration number",
  parameters: z.object({
    registrationNumber: z.string().min(7).max(8).describe("7-8 digit trademark registration number"),
    format: z.enum(["json", "xml"]).default("json").describe("Response format"),
  }),
  annotations: {
    title: "Trademark Search by Registration Number",
    readOnlyHint: true,
    openWorldHint: true,
  },
  execute: (args) =>
    checkApiKey().fold(
      async () =>
        (await fetchRecord(`rn${args.registrationNumber}`, args.format)).fold(
          (reason) => `Error fetching trademark data by registration number: ${reason}`,
          (record) => record,
        ),
      (missing) => Promise.resolve(missing),
    ),
})

export default server
