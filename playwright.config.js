// @ts-check
const { defineConfig, devices } = require("@playwright/test");

/* Starts the Python server, then runs the UI smoke tests against it.
   The tests avoid asserting on live AniList data so they stay reliable. */
module.exports = defineConfig({
  testDir: "./tests-e2e",
  timeout: 30000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "list" : "line",
  use: {
    baseURL: "http://127.0.0.1:8080",
    ...devices["Desktop Chrome"],
  },
  webServer: {
    command: "python server.py 8080",
    url: "http://127.0.0.1:8080",
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
