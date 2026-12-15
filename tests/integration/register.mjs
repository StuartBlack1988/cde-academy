// Lets Node run the app's lib/ code directly. lib/ imports siblings without a ".ts"
// extension (the Next bundler resolves them), so this adds it, and next/server and
// next/headers become next-stub.mjs. Loaded with --import.
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(`
      import { existsSync } from "node:fs";
      import { fileURLToPath } from "node:url";
      const stub = new URL("./next-stub.mjs", ${JSON.stringify(import.meta.url)}).href;
      export async function resolve(specifier, context, next) {
        if (specifier === "next/server" || specifier === "next/headers") return { url: stub, shortCircuit: true };
        if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\\.[cm]?[jt]sx?$/.test(specifier) && context.parentURL?.startsWith("file:")) {
          for (const suffix of [".ts", "/index.ts"]) {
            const url = new URL(specifier + suffix, context.parentURL);
            if (existsSync(fileURLToPath(url))) return next(url.href, context);
          }
        }
        return next(specifier, context);
      }
    `),
  import.meta.url,
);
