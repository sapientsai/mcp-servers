import type { Either } from "functype/either"
import { Left } from "functype/either"
import { UserError } from "somamcp"

import { MetricName } from "../brands"
import type { CreateDataPointParams, DakboardTime, DeleteDataPointsParams } from "../types"
import { formatMetricDetail, formatMetricList } from "../utils/formatters"
import { withClient } from "./with-client"

export const listMetrics = (): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.listMetrics()
    return result
      .mapLeft((error) => new UserError(`Failed to list metrics: ${error.message}`))
      .map((metrics) => formatMetricList(metrics))
  })

export const getMetric = (params: { metric_name: string }): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.getMetric(MetricName(params.metric_name))
    return result
      .mapLeft((error) => new UserError(`Failed to get metric ${params.metric_name}: ${error.message}`))
      .map((metric) => formatMetricDetail(params.metric_name, metric))
  })

export const createMetricDataPoints = (params: {
  metric_name: string
  data_points: ReadonlyArray<CreateDataPointParams>
}): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.createMetricDataPoints(MetricName(params.metric_name), params.data_points)
    return result
      .mapLeft(
        (error) => new UserError(`Failed to create data points for metric ${params.metric_name}: ${error.message}`),
      )
      .map(() => `Successfully created ${params.data_points.length} data point(s) for metric "${params.metric_name}".`)
  })

export const deleteMetric = (params: { metric_name: string }): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.deleteMetric(MetricName(params.metric_name))
    return result
      .mapLeft((error) => new UserError(`Failed to delete metric ${params.metric_name}: ${error.message}`))
      .map(() => `Metric "${params.metric_name}" has been deleted.`)
  })

export const deleteMetricDataPoints = (params: {
  metric_name: string
  timestamp: DakboardTime
}): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    // DAKboard deletes the whole metric when no timestamp comes, so an empty one is refused here.
    if (String(params.timestamp).trim() === "")
      return Left<UserError, string>(new UserError("delete_metric_data_points needs a timestamp; nothing was deleted."))
    const deleteParams: DeleteDataPointsParams = { timestamp: params.timestamp }
    const result = await client.deleteMetricDataPoints(MetricName(params.metric_name), deleteParams)
    return result
      .mapLeft(
        (error) => new UserError(`Failed to delete data points for metric ${params.metric_name}: ${error.message}`),
      )
      .map(() => `Data points at timestamp "${params.timestamp}" deleted from metric "${params.metric_name}".`)
  })
