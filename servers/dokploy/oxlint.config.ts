import functype from "ts-builds/oxlint-functype"

export default {
  ...functype,
  ignorePatterns: [...functype.ignorePatterns, "src/generated/**", "dist/**", "coverage/**"],
}
