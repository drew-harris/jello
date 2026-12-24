import { defineConfig } from "vite"
import solid from "vite-plugin-solid"
export default defineConfig({
  plugins: [solid()],
  build: {
    outDir: "dist/native",
    lib: { entry: "web/native.tsx", formats: ["es"], fileName: () => "jello.js" },
  },
})
