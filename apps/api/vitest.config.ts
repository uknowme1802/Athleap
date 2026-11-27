import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// Test files share one database, so they run one after another.
// SWC is needed so NestJS decorator metadata works under vitest.
export default defineConfig({
  test: { globals: true, root: "./", fileParallelism: false },
  plugins: [swc.vite({ module: { type: "es6" } })],
});
