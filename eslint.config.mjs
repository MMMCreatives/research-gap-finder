import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Same as the hosted edition: dynamic JSON boundaries in the engine stay warnings while schemas are refined.
  { rules: { "@typescript-eslint/no-explicit-any": "warn", "@typescript-eslint/no-unused-vars": "warn" } },
  // Provider adapters parse untyped JSON from outside services.
  { files: ["lib/research/sources/**"], rules: { "@typescript-eslint/no-explicit-any": "off" } },
  // The workspace is a client-side SPA with its own router (lib/nav), so plain anchors are intended.
  { files: ["workspace/**"], rules: { "@next/next/no-html-link-for-pages": "off" } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
