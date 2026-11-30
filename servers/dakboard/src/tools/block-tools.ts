import { UserError } from "fastmcp"
import { Map, Option } from "functype"
import type { Either } from "functype/either"
import { Try } from "functype/try"

import { BlockId, ScreenId } from "../brands"
import type { UpdateBlockParams } from "../types"
import { formatBlockDetail, formatBlockList } from "../utils/formatters"
import type { BlockPercentages } from "../utils/layout"
import { formatBlockLayout, parseScreenPagePercentages } from "../utils/layout"
import { withClient } from "./with-client"

export const listBlocks = (params: { screen_id: string }): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.listBlocks(ScreenId(params.screen_id))
    return result
      .mapLeft((error) => new UserError(`Failed to list blocks for screen ${params.screen_id}: ${error.message}`))
      .map((blocks) => formatBlockList(blocks, params.screen_id))
  })

export const getBlock = (params: { screen_id: string; block_id: string }): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const result = await client.getBlock(ScreenId(params.screen_id), BlockId(params.block_id))
    return result
      .mapLeft((error) => new UserError(`Failed to get block ${params.block_id}: ${error.message}`))
      .map((block) => formatBlockDetail(block))
  })

export const updateBlock = (
  params: { screen_id: string; block_id: string } & UpdateBlockParams,
): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const { screen_id, block_id, ...updateParams } = params
    const result = await client.updateBlock(ScreenId(screen_id), BlockId(block_id), updateParams)
    return result
      .mapLeft((error) => new UserError(`Failed to update block ${block_id}: ${error.message}`))
      .map((block) => `Block updated successfully.\n\n${formatBlockDetail(block)}`)
  })

const fetchScreenPercentages = async (screenUuid: string): Promise<Map<string, BlockPercentages>> => {
  const url = `https://dakboard.com/screen/uuid/${screenUuid}`
  const result = await Try.async(async (): Promise<Map<string, BlockPercentages>> => {
    const response = await fetch(url)
    if (!response.ok) return Map.empty<string, BlockPercentages>()
    const html = await response.text()
    return parseScreenPagePercentages(html)
  })
  return result.getOrElse(() => Map.empty<string, BlockPercentages>())
}

export const visualizeLayout = (params: {
  screen_id: string
  screen_uuid?: string
}): Promise<Either<UserError, string>> =>
  withClient(async (client) => {
    const blocksResult = await client.listBlocks(ScreenId(params.screen_id))
    return blocksResult
      .mapLeft((e) => new UserError(`Failed to get layout for screen ${params.screen_id}: ${e.message}`))
      .mapAsync(async (blocks) => {
        const pctMap = await Option(params.screen_uuid).fold(
          () => Promise.resolve(Map.empty<string, BlockPercentages>()),
          (screenUuid) => fetchScreenPercentages(screenUuid),
        )
        return formatBlockLayout(blocks, pctMap)
      })
  })
