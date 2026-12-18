import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

const outputDir = process.env.WSIP_QUALITY_OUTPUT_DIR ?? "./test-results/quality";

export default defineConfig({
  ...base,
  testDir: "./tests/quality",
  outputDir,
  snapshotPathTemplate: "{testDir}/baselines/{projectName}/{arg}{ext}",
  timeout: 120_000,
  retries: 0,
  fullyParallel: false,
  workers: 1,
  reporter: [["line"], ["json", { outputFile: `${outputDir}/report.json` }]],
  use: {
    ...base.use,
    serviceWorkers: "block",
    contextOptions: { reducedMotion: "reduce" },
    timezoneId: "UTC",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "retain-on-failure",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
