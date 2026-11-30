import { UserError } from "fastmcp"
import type { Either } from "functype/either"

import { DeviceId } from "../brands"
import type { UpdateDeviceParams } from "../types"
import { formatDeviceDetail, formatDeviceList } from "../utils/formatters"
import { withClient } from "./with-client"

export const listDevices = (): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.listDevices()
    return result
      .mapLeft((error) => new UserError(`Failed to list devices: ${error.message}`))
      .map((devices) => formatDeviceList(devices))
  })

export const getDevice = (params: { device_id: string }): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.getDevice(DeviceId(params.device_id))
    return result
      .mapLeft((error) => new UserError(`Failed to get device ${params.device_id}: ${error.message}`))
      .map((device) => formatDeviceDetail(device))
  })

export const updateDevice = (params: { device_id: string } & UpdateDeviceParams): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const { device_id, ...updateParams } = params
    const result = await client.updateDevice(DeviceId(device_id), updateParams)
    return result
      .mapLeft((error) => new UserError(`Failed to update device ${device_id}: ${error.message}`))
      .map((device) => `Device updated successfully.\n\n${formatDeviceDetail(device)}`)
  })
