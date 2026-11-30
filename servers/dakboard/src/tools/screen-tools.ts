import { UserError } from "fastmcp"
import type { Either } from "functype/either"

import { ScreenId } from "../brands"
import type { UpdateScreenParams } from "../types"
import { formatScreenDetail, formatScreenList } from "../utils/formatters"
import { withClient } from "./with-client"

export const listScreens = (): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.listScreens()
    return result
      .mapLeft((error) => new UserError(`Failed to list screens: ${error.message}`))
      .map((screens) => formatScreenList(screens))
  })

export const getScreen = (params: { screen_id: string }): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.getScreen(ScreenId(params.screen_id))
    return result
      .mapLeft((error) => new UserError(`Failed to get screen ${params.screen_id}: ${error.message}`))
      .map((screen) => formatScreenDetail(screen))
  })

export const updateScreen = (params: { screen_id: string } & UpdateScreenParams): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const { screen_id, ...updateParams } = params
    const result = await client.updateScreen(ScreenId(screen_id), updateParams)
    return result
      .mapLeft((error) => new UserError(`Failed to update screen ${screen_id}: ${error.message}`))
      .map((screen) => `Screen updated successfully.\n\n${formatScreenDetail(screen)}`)
  })
