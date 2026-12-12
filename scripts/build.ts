import { build, context, type BuildOptions } from "esbuild"
import { copyFileSync, readFileSync } from "node:fs"
import { join } from "node:path"

// Desktop only loads files inside the manifest folder. Bundle the shared
// models and RPC definitions, leaving just the native modules to the host.
export function gui(outdir: string): BuildOptions {
  return {
    entryPoints: ["desktop/init.ts"],
    outfile: join(outdir, "init.js"),
    bundle: true,
    format: "cjs",
    target: "es2021",
    legalComments: "inline",
    plugins: [{
      name: "desktop",
      setup(builder) {
        builder.onResolve({ filter: /^@(opencode\/plugin|rune\/ui)$/ }, args => ({ path: args.path, external: true }))
        builder.onLoad({ filter: /desktop\/init\.ts$/ }, args => ({
          contents: readFileSync(args.path), loader: "ts", watchFiles: ["desktop/plugin.toml"],
        }))
        builder.onEnd(result => {
          if (!result.errors.length) copyFileSync("desktop/plugin.toml", join(outdir, "plugin.toml"))
        })
      },
    }],
  }
}

if (import.meta.main) {
  const options = { ...gui("dist/gui"), logLevel: "info" as const }
  if (process.argv.includes("--watch")) await (await context(options)).watch()
  else await build(options)
}
