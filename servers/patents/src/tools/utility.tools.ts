import { Option, tryCatchAsync } from "functype"
import type { SomaServerInstance } from "somamcp"
import { z } from "zod"

import { epoHealthCheck } from "../clients/epo-ops.client"
import { config, getAvailableSources } from "../lib/config"
import { respond } from "../lib/respond"
import type { ApiStatus } from "../lib/types"

const UTILITY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const

const STATUS_CODE_MAP: Record<string, string> = {
  "0": "Unknown",
  "1": "Abandoned -- Failure to Respond to an Office Action",
  "2": "Abandoned -- Failure to Pay Issue Fee",
  "3": "Abandoned -- After Examiner's Answer or Board Decision",
  "5": "Abandoned -- Expressly Abandoned",
  "17": "Docketed New Case - Ready for Examination",
  "19": "Application Dispatched from Preexam, Not Yet Docketed",
  "20": "Awaiting TC Resp., Issue Fee Not Paid",
  "30": "Patented Case",
  "41": "Non Final Action Mailed",
  "44": "Advisory Action Mailed",
  "47": "Final Rejection Mailed",
  "60": "Response to Non-Final Office Action Entered and Forwarded to Examiner",
  "62": "Response after Non-Final Action Forwarded to Examiner",
  "63": "Response after Final Action Forwarded to Examiner",
  "70": "Notice of Allowance Mailed -- Application Received in Office of Publications",
  "71": "Issue Fee Payment Received",
  "80": "Sent to Classification Contractor",
  "85": "Response to Election/Restriction Filed",
  "90": "Application Undergoing Preexam Processing",
  "93": "Notice of Appeal Filed",
  "95": "Appeal Brief (or Coverage) Filed",
  "97": "On Appeal -- Awaiting Decision by the Board of Appeals",
  "100": "IDS Considered",
  "150": "Patent Expired Due to NonPayment of Maintenance Fees Under 37 CFR 1.362",
  "156": "Provisional Application Expired",
  "160": "RCE Filed",
  "161": "Application Ser No. Filing Date Fixed",
  "250": "Certificate of Correction Filed",
  "500": "Abandoned -- Incomplete Application",
}

const CPC_SECTION_MAP: Record<string, string> = {
  A: "Human Necessities",
  B: "Performing Operations; Transporting",
  C: "Chemistry; Metallurgy",
  D: "Textiles; Paper",
  E: "Fixed Constructions",
  F: "Mechanical Engineering; Lighting; Heating; Weapons; Blasting",
  G: "Physics",
  H: "Electricity",
  Y: "General Tagging of New Technological Developments",
}

const CPC_CLASS_MAP: Record<string, string> = {
  A01: "Agriculture; Forestry; Animal Husbandry; Hunting; Trapping; Fishing",
  A23: "Foods or Foodstuffs; Treatment Thereof",
  A61: "Medical or Veterinary Science; Hygiene",
  A63: "Sports; Games; Amusements",
  B01: "Physical or Chemical Processes or Apparatus in General",
  B25: "Hand Tools; Portable Power-Driven Tools; Manipulators",
  B29: "Working of Plastics; Working of Substances in a Plastic State in General",
  B60: "Vehicles in General",
  B65: "Conveying; Packing; Storing; Handling Thin or Filamentary Material",
  C07: "Organic Chemistry",
  C08: "Organic Macromolecular Compounds",
  C12: "Biochemistry; Beer; Spirits; Wine; Vinegar; Microbiology; Enzymology; Mutation or Genetic Engineering",
  E04: "Building",
  F16: "Engineering Elements and Units",
  G01: "Measuring; Testing",
  G02: "Optics",
  G05: "Controlling; Regulating",
  G06: "Computing; Calculating or Counting",
  G06F: "Electric Digital Data Processing",
  G06N: "Computing Arrangements Based on Specific Computational Models (AI/ML)",
  G06Q: "Information and Communication Technology for Administrative, Commercial, Financial, or Management Purposes",
  G06T: "Image Data Processing or Generation",
  G06V: "Image or Video Recognition or Understanding",
  G08: "Signalling",
  G09: "Educating; Cryptography; Display; Advertising; Seals",
  G10: "Musical Instruments; Acoustics",
  G11: "Information Storage",
  G16: "Information and Communication Technology Specially Adapted for Specific Application Fields",
  H01: "Electric Elements",
  H02: "Generation; Conversion; or Distribution of Electric Power",
  H03: "Electronic Circuitry",
  H04: "Electric Communication Technique",
  H04L: "Transmission of Digital Information",
  H04N: "Pictorial Communication (Television)",
  H04W: "Wireless Communication Networks",
  H05: "Electric Techniques Not Otherwise Provided For",
  H10: "Semiconductor Devices; Electric Solid-State Devices Not Otherwise Provided For",
  Y02: "Technologies or Applications for Mitigation or Adaptation Against Climate Change",
  Y10: "Technical Subjects Covered by Former USPC",
}

const checkApiHealth = async (
  name: string,
  url: string,
  headers?: Record<string, string>,
): Promise<{ healthy: boolean; error?: string }> => {
  const response = await tryCatchAsync(
    () => fetch(url, { headers, signal: AbortSignal.timeout(10000) }),
    (e) => (e instanceof Error ? e.message : String(e)),
  )
  return response.fold<{ healthy: boolean; error?: string }>(
    (error) => ({ healthy: false, error }),
    ({ ok, status }) => (ok ? { healthy: true } : { healthy: false, error: `HTTP ${status}` }),
  )
}

/**
 * The live probes `buildApiStatuses` runs, injectable so tests can pin each outcome without
 * reaching the network.
 */
export type HealthProbes = {
  readonly odp: () => Promise<{ healthy: boolean; error?: string }>
  readonly epo: () => Promise<{ healthy: boolean; error?: string }>
}

const defaultProbes: HealthProbes = {
  odp: () =>
    checkApiHealth(
      "ODP",
      "https://api.uspto.gov/api/v1/patent/applications/14412875",
      config.usptoApiKey ? { "X-API-KEY": config.usptoApiKey } : undefined,
    ),
  epo: epoHealthCheck,
}

/**
 * Builds the per-source status list behind `check-api-status`.
 *
 * Each configured source is probed. This is load-bearing: EPO previously reported
 * `healthy: false` whenever it was configured, because the status object was initialised false
 * and only the *unconfigured* branch ever assigned to it — so a working EPO account looked
 * identical to a broken one. Exported for testing.
 */
export const buildApiStatuses = async (probes: HealthProbes = defaultProbes): Promise<ReadonlyArray<ApiStatus>> => {
  const sources = getAvailableSources(config)
  const isConfigured = (name: string): boolean => sources.some((source) => source.name === name && source.configured)

  const probed = async (
    name: string,
    configured: boolean,
    probe: HealthProbes["odp"],
    missing: string,
  ): Promise<ApiStatus> =>
    configured ? { name, configured, ...(await probe()) } : { name, configured, healthy: false, error: missing }

  const bqConfigured = isConfigured("Google BigQuery")

  return [
    await probed("ODP (USPTO Open Data Portal)", isConfigured("USPTO ODP"), probes.odp, "USPTO_API_KEY not set"),
    await probed(
      "EPO (European Patent Office)",
      isConfigured("EPO OPS"),
      probes.epo,
      "EPO_CONSUMER_KEY / EPO_CONSUMER_SECRET not set",
    ),
    // BigQuery. Credential presence only — this is not a live probe, unlike the two above.
    {
      name: "Google BigQuery (Patents Public Data)",
      configured: bqConfigured,
      healthy: bqConfigured,
      ...(bqConfigured
        ? {}
        : { error: "GOOGLE_CLOUD_PROJECT / GOOGLE_APPLICATION_CREDENTIALS or GOOGLE_CREDENTIALS_JSON not set" }),
    },
  ]
}

/** What the CPC tables say about a code, or its parent class and section when it isn't listed. */
const cpcInfo = (code: string): Record<string, unknown> => {
  const listed = Option(CPC_CLASS_MAP[code]).map((description) => ({
    code,
    description,
    level: code.length <= 3 ? "class" : "subclass",
  }))
  const section = Option(code.length === 1 ? CPC_SECTION_MAP[code] : undefined).map((description) => ({
    code,
    description,
    level: "section",
  }))

  return listed
    .orElse(() => section)
    .getOrElse(() => {
      const classCode = code.slice(0, 3)
      const sectionCode = code.slice(0, 1)
      const parentClass = CPC_CLASS_MAP[classCode]
      const parentSection = CPC_SECTION_MAP[sectionCode]
      return {
        code,
        description: null,
        level: "unknown",
        ...(parentClass ? { parentClass: { code: classCode, description: parentClass } } : {}),
        ...(parentSection ? { parentSection: { code: sectionCode, description: parentSection } } : {}),
        ...(parentClass || parentSection ? {} : { error: `No CPC data found for code: ${code}` }),
      }
    })
}

/** What a USPTO status code means, or every known code when it isn't one. */
const statusCodeInfo = (code: string): Record<string, unknown> =>
  Option(STATUS_CODE_MAP[code]).fold<Record<string, unknown>>(
    () => ({
      code,
      description: null,
      error: `Unknown status code: ${code}. Common codes include: ${Object.keys(STATUS_CODE_MAP).slice(0, 10).join(", ")}...`,
      availableCodes: Object.entries(STATUS_CODE_MAP).map(([c, d]) => ({ code: c, description: d })),
    }),
    (description) => ({ code, description }),
  )

export const registerUtilityTools = (server: SomaServerInstance): void => {
  server.addTool({
    name: "check-api-status",
    description: "Check the health and configuration status of all patent data APIs (ODP, EPO, BigQuery).",
    parameters: z.object({}),
    annotations: UTILITY_ANNOTATIONS,
    execute: () => respond(async () => JSON.stringify({ statuses: await buildApiStatuses() })),
  })

  server.addTool({
    name: "get-cpc-info",
    description:
      "Look up CPC (Cooperative Patent Classification) code information. Returns the description for a given CPC section, class, or subclass code.",
    parameters: z.object({
      code: z.string().describe("CPC classification code (e.g., G06, H04L, A61)"),
    }),
    annotations: UTILITY_ANNOTATIONS,
    execute: (args) => Promise.resolve(JSON.stringify(cpcInfo(args.code.toUpperCase().trim()))),
  })

  server.addTool({
    name: "get-status-code",
    description:
      "Look up the meaning of a USPTO application status code. Returns a human-readable description of what the status code indicates about the application's current state.",
    parameters: z.object({
      code: z.string().describe("USPTO application status code (numeric string)"),
    }),
    annotations: UTILITY_ANNOTATIONS,
    execute: (args) => Promise.resolve(JSON.stringify(statusCodeInfo(args.code.trim()))),
  })
}
