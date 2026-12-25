import functype from "ts-builds/oxlint-functype"

export default {
  ...functype,
  overrides: [
    ...functype.overrides,
    {
      files: ["test/**/*.ts", "**/*.spec.ts", "**/*.test.ts"],
      rules: {
        // Test-scope mutable fixtures (tmpdir paths populated in beforeAll) are
        // the idiomatic vitest pattern; no-let is overly strict for that.
        "functype/no-let": "off",
      },
    },
  ],
}
