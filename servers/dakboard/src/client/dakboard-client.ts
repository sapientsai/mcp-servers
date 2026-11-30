import { None, type Option, Some } from "functype"
import type { Either } from "functype/either"
import { Left, Right } from "functype/either"
import { Try } from "functype/try"

import type { ApiKey } from "../brands"
import type { BlockId, DeviceId, LoopId, MetricName, ScreenId } from "../brands"
import type {
  CreateDataPointParams,
  DakboardApiError,
  DakboardBlock,
  DakboardBlockDetail,
  DakboardDataPoint,
  DakboardDevice,
  DakboardLoop,
  DakboardLoopDetail,
  DakboardMetric,
  DakboardMetricDetail,
  DakboardScreen,
  DakboardScreenDetail,
  DeleteDataPointsParams,
  UpdateBlockParams,
  UpdateDeviceParams,
  UpdateScreenParams,
} from "../types"

const BASE_URL = "https://dakboard.com/api/2"

const toFormBody = (body: Record<string, unknown>): string =>
  new URLSearchParams(
    Object.entries(body).reduce<Record<string, string>>((acc, [key, value]) => {
      if (value !== undefined && value !== null) {
        if (Array.isArray(value)) {
          value.forEach((item, index) => {
            acc[`${key}[${index}]`] = String(item)
          })
        } else {
          acc[key] = String(value)
        }
      }
      return acc
    }, {}),
  ).toString()

const buildRequestOptions = (method: string, body?: Record<string, unknown>): RequestInit => {
  if (body && (method === "PUT" || method === "POST")) {
    return { method, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: toFormBody(body) }
  }
  if (body && method === "DELETE") {
    return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
  }
  return { method, headers: {} }
}

const parseResponseBody = <T>(text: string): Either<DakboardApiError, T> => {
  if (!text || text.trim() === "") {
    return Right<DakboardApiError, T>({} as T)
  }

  return Try(() => JSON.parse(text) as T).toEither((): DakboardApiError => ({
    type: "parse",
    message: "Failed to parse DAKboard API response",
  }))
}

const sendRequest = async <T>(url: string, options: RequestInit): Promise<Either<DakboardApiError, T>> => {
  const response = await Try.async(async (): Promise<Either<DakboardApiError, string>> => {
    const res = await fetch(url, options)
    if (!res.ok) {
      return Left<DakboardApiError, string>({
        type: "api",
        message: `DAKboard API error: ${res.status} ${res.statusText}`,
        status: res.status,
      })
    }
    return Right<DakboardApiError, string>(await res.text())
  })

  return response
    .toEither((error): DakboardApiError => ({ type: "network", message: `Network error: ${error.message}` }))
    .flatMap((result) => result)
    .flatMap((text) => parseResponseBody<T>(text))
}

const createDakboardClient = (apiKey: ApiKey) => {
  const request = <T>(
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<Either<DakboardApiError, T>> => {
    const url = `${BASE_URL}${path}?api_key=${apiKey}`

    return Try(() => buildRequestOptions(method, body)).fold(
      () =>
        Promise.resolve(
          Left<DakboardApiError, T>({
            type: "unknown",
            message: "Failed to build request options",
          }),
        ),
      (options) => sendRequest<T>(url, options),
    )
  }

  // Screens
  const listScreens = (): Promise<Either<DakboardApiError, ReadonlyArray<DakboardScreen>>> => request("GET", "/screens")

  const getScreen = (id: ScreenId): Promise<Either<DakboardApiError, DakboardScreenDetail>> =>
    request("GET", `/screens/${id}`)

  const updateScreen = (
    id: ScreenId,
    params: UpdateScreenParams,
  ): Promise<Either<DakboardApiError, DakboardScreenDetail>> =>
    request("PUT", `/screens/${id}`, params as Record<string, unknown>)

  // Blocks
  const listBlocks = (screenId: ScreenId): Promise<Either<DakboardApiError, ReadonlyArray<DakboardBlock>>> =>
    request("GET", `/screens/${screenId}/blocks`)

  const getBlock = (screenId: ScreenId, blockId: BlockId): Promise<Either<DakboardApiError, DakboardBlockDetail>> =>
    request("GET", `/screens/${screenId}/blocks/${blockId}`)

  const updateBlock = (
    screenId: ScreenId,
    blockId: BlockId,
    params: UpdateBlockParams,
  ): Promise<Either<DakboardApiError, DakboardBlockDetail>> =>
    request("PUT", `/screens/${screenId}/blocks/${blockId}`, params as Record<string, unknown>)

  // Loops
  const listLoops = (): Promise<Either<DakboardApiError, ReadonlyArray<DakboardLoop>>> => request("GET", "/loops")

  const getLoop = (id: LoopId): Promise<Either<DakboardApiError, DakboardLoopDetail>> => request("GET", `/loops/${id}`)

  // Devices
  const listDevices = (): Promise<Either<DakboardApiError, ReadonlyArray<DakboardDevice>>> => request("GET", "/devices")

  const getDevice = (id: DeviceId): Promise<Either<DakboardApiError, DakboardDevice>> =>
    request("GET", `/devices/${id}`)

  const updateDevice = (id: DeviceId, params: UpdateDeviceParams): Promise<Either<DakboardApiError, DakboardDevice>> =>
    request("PUT", `/devices/${id}`, params as Record<string, unknown>)

  // Metrics
  const listMetrics = (): Promise<Either<DakboardApiError, ReadonlyArray<DakboardMetric>>> => request("GET", "/metrics")

  const getMetric = (name: MetricName): Promise<Either<DakboardApiError, DakboardMetricDetail>> =>
    request("GET", `/metrics/${name}`)

  const createMetricDataPoints = (
    name: MetricName,
    dataPoints: ReadonlyArray<CreateDataPointParams>,
  ): Promise<Either<DakboardApiError, ReadonlyArray<DakboardDataPoint>>> =>
    request("POST", `/metrics/${name}`, { data_points: dataPoints } as unknown as Record<string, unknown>)

  const deleteMetric = (name: MetricName): Promise<Either<DakboardApiError, unknown>> =>
    request("DELETE", `/metrics/${name}`)

  const deleteMetricDataPoints = (
    name: MetricName,
    params: DeleteDataPointsParams,
  ): Promise<Either<DakboardApiError, unknown>> =>
    request("DELETE", `/metrics/${name}`, params as Record<string, unknown>)

  return Object.freeze({
    listScreens,
    getScreen,
    updateScreen,
    listBlocks,
    getBlock,
    updateBlock,
    listLoops,
    getLoop,
    listDevices,
    getDevice,
    updateDevice,
    listMetrics,
    getMetric,
    createMetricDataPoints,
    deleteMetric,
    deleteMetricDataPoints,
  })
}

export type DakboardClient = ReturnType<typeof createDakboardClient>

const clientRef: { current: Option<DakboardClient> } = { current: None() }

export const initializeDakboardClient = (apiKey: ApiKey): DakboardClient => {
  const c = createDakboardClient(apiKey)
  clientRef.current = Some(c)
  return c
}

export const getDakboardClient = (): Option<DakboardClient> => clientRef.current
