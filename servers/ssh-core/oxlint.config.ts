import functype from "ts-builds/oxlint-functype"

export default {
  ...functype,
  overrides: [
    ...functype.overrides,
    {
      files: ["test/**/*.ts", "**/*.spec.ts", "**/*.test.ts"],
      rules: {
        "functype/no-let": "off",
      },
    },
  ],
}
