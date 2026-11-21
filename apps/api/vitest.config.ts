import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// SWC is needed so NestJS decorator metadata works under vitest.
export default defineConfig({
  test: { globals: true, root: "./" },
  plugins: [swc.vite({ module: { type: "es6" } })],
});
