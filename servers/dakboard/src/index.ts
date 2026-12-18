import dotenv from "dotenv"
import { Either } from "functype/either"
import type { TransportConfig, UserError } from "somamcp"
import { createServer } from "somamcp/node"
import { z } from "zod"

import { ApiKey } from "./brands"
import { getDakboardClient, initializeDakboardClient } from "./client/dakboard-client"
import {
  createMetricDataPoints,
  deleteMetric,
  deleteMetricDataPoints,
  getBlock,
  getDevice,
  getLoop,
  getMetric,
  getScreen,
  listBlocks,
  listDevices,
  listLoops,
  listMetrics,
  listScreens,
  updateBlock,
  updateDevice,
  updateScreen,
  visualizeLayout,
} from "./tools"

// quiet: dotenv 17 prints an "injected env" line to stdout, and on stdio stdout is the MCP channel.
dotenv.config({ quiet: true })

declare const __VERSION__: string
const VERSION = (typeof __VERSION__ !== "undefined" ? __VERSION__ : "0.0.0-dev") as `${number}.${number}.${number}`

const setupDakboardClient = () => {
  const apiKey = process.env.DAKBOARD_API_KEY
  if (!apiKey) {
    console.error("[Error] DAKBOARD_API_KEY is required")
    console.error("[Error] Set the DAKBOARD_API_KEY environment variable with your DAKboard API key")
    process.exit(1)
  }

  initializeDakboardClient(ApiKey(apiKey))
  console.error("[Setup] DAKboard client initialized")
}

// somamcp reports a thrown UserError as a tool error, so the Left is rethrown as it is.
const unwrapResult = <T>(result: Either<UserError, T>): T => result.orThrow((e) => e)

const server = createServer({
  name: "dakboard-mcp-server",
  version: VERSION,
  instructions: `A DAKboard MCP server for managing digital dashboard screens, blocks, devices, loops, and metrics.

Available capabilities:
- List, view, and update screens
- List, view, and update blocks within screens
- List and view screen loops
- List, view, and update devices
- List, view, create, and delete metrics and data points`,
})

// Connection test
server.addTool({
  name: "test_dakboard_connection",
  description: "Test the DAKboard MCP Server connection and configuration",
  parameters: z.object({}),
  execute: () => {
    const client = getDakboardClient()
    const hasClient = client.fold(
      () => "No",
      () => "Yes",
    )

    return Promise.resolve(`DAKboard MCP Server Status:
- Server: Running
- Client Initialized: ${hasClient}
- Version: ${VERSION}

Ready to handle DAKboard API requests!`)
  },
})

// Screen tools
server.addTool({
  name: "list_screens",
  description: "List all DAKboard screens",
  parameters: z.object({}),
  execute: async () => unwrapResult(await listScreens()),
})

server.addTool({
  name: "get_screen",
  description: "Get detailed information about a specific DAKboard screen including settings",
  parameters: z.object({
    screen_id: z.string().describe("The DAKboard screen ID"),
  }),
  execute: async (args) => unwrapResult(await getScreen(args)),
})

server.addTool({
  name: "update_screen",
  description: "Update a DAKboard screen's settings (name, orientation, dimensions, refresh rate)",
  parameters: z.object({
    screen_id: z.string().describe("The DAKboard screen ID"),
    name: z.string().optional().describe("New screen name"),
    orientation: z.string().optional().describe("Screen orientation"),
    width: z.number().optional().describe("Screen width in pixels"),
    height: z.number().optional().describe("Screen height in pixels"),
    is_default: z.number().min(0).max(1).optional().describe("Set as default screen (0 or 1)"),
    refresh: z.number().optional().describe("Refresh interval in seconds"),
  }),
  execute: async (args) => unwrapResult(await updateScreen(args)),
})

// Block tools
server.addTool({
  name: "list_blocks",
  description: "List all blocks on a DAKboard screen",
  parameters: z.object({
    screen_id: z.string().describe("The DAKboard screen ID"),
  }),
  execute: async (args) => unwrapResult(await listBlocks(args)),
})

server.addTool({
  name: "get_block",
  description: "Get detailed information about a specific block on a DAKboard screen",
  parameters: z.object({
    screen_id: z.string().describe("The DAKboard screen ID"),
    block_id: z.string().describe("The block ID"),
  }),
  execute: async (args) => unwrapResult(await getBlock(args)),
})

server.addTool({
  name: "update_block",
  description:
    "Update a block on a DAKboard screen (position, size, content, visibility). " +
    "IMPORTANT: DAKboard uses non-linear per-block coordinate scaling. The API coordinate values (x, y, w, h) " +
    "do NOT map 1:1 to screen pixels, and updating a block changes its scaling factor permanently. " +
    "Use rendered pixel values at 1920x1080 design resolution as coordinate values. " +
    "Use visualize_screen_layout with screen_uuid first to see the actual layout before making changes.",
  parameters: z.object({
    screen_id: z.string().describe("The DAKboard screen ID"),
    block_id: z.string().describe("The block ID"),
    name: z.string().optional().describe("Block name"),
    w: z.number().optional().describe("Width in pixels at 1920x1080 design resolution"),
    h: z.number().optional().describe("Height in pixels at 1920x1080 design resolution"),
    x: z.number().optional().describe("X position in pixels at 1920x1080 design resolution"),
    y: z.number().optional().describe("Y position in pixels at 1920x1080 design resolution"),
    is_disabled: z.number().min(0).max(1).optional().describe("Disable block (0 or 1)"),
    z_index: z.number().optional().describe("Z-index for layering"),
    text: z.string().optional().describe("Text content"),
    url: z.string().optional().describe("URL content"),
  }),
  execute: async (args) => unwrapResult(await updateBlock(args)),
})

server.addTool({
  name: "visualize_screen_layout",
  description:
    "Visualize the spatial layout of blocks on a DAKboard screen as an ASCII diagram. Provide screen_uuid for accurate CSS-based rendering (from the public screen URL), otherwise falls back to API coordinates.",
  parameters: z.object({
    screen_id: z.string().describe("The DAKboard screen ID"),
    screen_uuid: z
      .string()
      .optional()
      .describe("The screen UUID from the public URL (e.g. '65ac6663-13508f-ea84-b4dd5a6c6616') for accurate layout"),
  }),
  execute: async (args) => unwrapResult(await visualizeLayout(args)),
})

// Loop tools
server.addTool({
  name: "list_loops",
  description: "List all DAKboard screen loops",
  parameters: z.object({}),
  execute: async () => unwrapResult(await listLoops()),
})

server.addTool({
  name: "get_loop",
  description: "Get detailed information about a DAKboard screen loop including its screen rotation",
  parameters: z.object({
    loop_id: z.string().describe("The loop ID"),
  }),
  execute: async (args) => unwrapResult(await getLoop(args)),
})

// Device tools
server.addTool({
  name: "list_devices",
  description: "List all DAKboard devices",
  parameters: z.object({}),
  execute: async () => unwrapResult(await listDevices()),
})

server.addTool({
  name: "get_device",
  description: "Get detailed information about a specific DAKboard device",
  parameters: z.object({
    device_id: z.string().describe("The device ID"),
  }),
  execute: async (args) => unwrapResult(await getDevice(args)),
})

server.addTool({
  name: "update_device",
  description: "Update a DAKboard device's settings (name, IP address, assigned screen)",
  parameters: z.object({
    device_id: z.string().describe("The device ID"),
    name: z.string().optional().describe("Device name"),
    ip_addr: z.string().optional().describe("Device IP address"),
    screen_id: z.string().optional().describe("Assign device to a screen ID"),
  }),
  execute: async (args) => unwrapResult(await updateDevice(args)),
})

// Metric tools
server.addTool({
  name: "list_metrics",
  description: "List all DAKboard custom metrics",
  parameters: z.object({}),
  execute: async () => unwrapResult(await listMetrics()),
})

server.addTool({
  name: "get_metric",
  description: "Get a DAKboard metric with its data points",
  parameters: z.object({
    metric_name: z.string().describe("The metric name"),
  }),
  execute: async (args) => unwrapResult(await getMetric(args)),
})

/** DAKboard takes a time as text, such as "2023-01-01 00:00:00", or as Unix seconds. */
// Never empty: a delete with no timestamp removes the whole metric.
const DAKBOARD_TIME = z.union([z.string().min(1), z.number().int()])

server.addTool({
  name: "create_metric_data_points",
  description:
    "Add data points to a DAKboard metric, creating the metric if it is new. Up to 100 points per call; DAKboard keeps the newest 1,000 per metric and takes 30 API calls a minute.",
  parameters: z.object({
    metric_name: z.string().describe("The metric name"),
    data_points: z
      .array(
        z.object({
          value: z.union([z.string().max(255), z.number()]).describe("Data point value (text up to 255 characters)"),
          timestamp: DAKBOARD_TIME.optional().describe("When it was measured (defaults to now)"),
          expires: DAKBOARD_TIME.optional().describe("When DAKboard should remove it"),
        }),
      )
      .min(1)
      .max(100)
      .describe("Data points to add"),
  }),
  execute: async (args) => unwrapResult(await createMetricDataPoints(args)),
})

server.addTool({
  name: "delete_metric",
  description: "Delete a DAKboard metric and all its data points. WARNING: This cannot be undone.",
  parameters: z.object({
    metric_name: z.string().describe("The metric name to delete"),
  }),
  execute: async (args) => unwrapResult(await deleteMetric(args)),
})

server.addTool({
  name: "delete_metric_data_points",
  description: "Delete data points from a DAKboard metric at a specific timestamp",
  parameters: z.object({
    metric_name: z.string().describe("The metric name"),
    timestamp: DAKBOARD_TIME.describe("Timestamp of the data points to delete, as get_metric shows it"),
  }),
  execute: async (args) => unwrapResult(await deleteMetricDataPoints(args)),
})

/** Starts the server, or exits with the reason when it can't (a port in use, say). */
const startOrExit = (transport: TransportConfig): Promise<void> =>
  server.start(transport).catch((error: unknown) => {
    console.error("[Error] Failed to start server:", error)
    process.exit(1)
  })

// Initialize and start
const startServer = async (): Promise<void> => {
  setupDakboardClient()

  const useHttp = process.env.TRANSPORT_TYPE === "httpStream" || process.env.TRANSPORT_TYPE === "http"
  const port = parseInt(process.env.PORT ?? "3000")
  const host = process.env.HOST ?? "127.0.0.1"

  if (useHttp) {
    console.error(`[Setup] Starting HTTP server on ${host}:${port}`)
    await startOrExit({
      transportType: "httpStream",
      httpStream: { port, host, endpoint: "/mcp" },
    })
    console.error(`[Setup] HTTP server ready at http://${host}:${port}/mcp`)
  } else {
    console.error("[Setup] Starting in stdio mode")
    await startOrExit({ transportType: "stdio" })
  }
}

async function main() {
  const started = await Either.fromPromise(startServer(), (error: unknown) => error)
  started.fold(
    (error) => {
      console.error("[Error] Failed to start server:", error)
      process.exit(1)
    },
    () => undefined,
  )
}

process.on("SIGINT", () => {
  console.error("[Shutdown] Shutting down DAKboard MCP Server...")
  process.exit(0)
})

process.on("SIGTERM", () => {
  console.error("[Shutdown] Shutting down DAKboard MCP Server...")
  process.exit(0)
})

main().catch(console.error)
