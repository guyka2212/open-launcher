// Builds the API as a single bundled Node.js function using Vercel's Build Output API v3.
// https://vercel.com/docs/build-output-api/v3
import { build } from "esbuild";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, ".vercel", "output");
const fn = join(out, "functions", "index.func");

await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });

await build({
  entryPoints: [join(root, "src", "vercel.ts")],
  outfile: join(fn, "index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  minify: true,
  sourcemap: false,
  legalComments: "none",
  // Production talks to Turso over HTTPS; use libsql's pure-JS client, not the native driver.
  plugins: [
    {
      name: "libsql-web",
      setup(b) {
        b.onResolve({ filter: /^@libsql\/client$/ }, (args) =>
          b.resolve("@libsql/client/web", { kind: args.kind, resolveDir: args.resolveDir }),
        );
      },
    },
  ],
  // Some bundled CJS deps call require(); give ESM output a require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});

await writeFile(
  join(fn, ".vc-config.json"),
  JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true }, null, 2),
);
await writeFile(join(fn, "package.json"), JSON.stringify({ type: "module" }));
await writeFile(
  join(out, "config.json"),
  JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }, null, 2),
);
console.log("Vercel output written to", out);
