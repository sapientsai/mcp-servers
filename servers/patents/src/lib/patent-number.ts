const kindCodePattern = /[-\s]?([A-Z]\d?)$/

const countryPrefixPattern = /^(US|EP|WO|JP|CN|KR|DE|FR|GB|CA|AU)[\s-]*/i

export const normalizePatentNumber = (input: string): string => {
  const trimmed = input.trim()

  const kindMatch = kindCodePattern.exec(trimmed)
  const kindCode = kindMatch?.[1] ?? ""
  const withoutKind = trimmed.slice(0, kindMatch?.index)

  const withoutPrefix = withoutKind.replace(countryPrefixPattern, "")

  const digitsOnly = withoutPrefix.replace(/[/,\s-]/g, "")

  return `${digitsOnly}${kindCode}`
}
