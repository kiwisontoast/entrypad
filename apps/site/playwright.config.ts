import { defineConfig, devices } from "@playwright/test";

const isCI = !!process.env.CI;
// ENTRYPAD_E2E_PORT lets a second checkout (a git worktree) run its own
// server alongside this one.
const port = Number(process.env.ENTRYPAD_E2E_PORT ?? 4173);
// ENTRYPAD_E2E_URL runs the tests against a deployed site instead, e.g. the
// launch suite against https://entrypad.devshroff.com; no local server starts.
const remote = process.env.ENTRYPAD_E2E_URL;
// The tests build and serve the site themselves. A server already on the port
// is refused, since nothing shows it is this checkout's test build, unless
// ENTRYPAD_E2E_REUSE=1 says it is.
const reuse = !isCI && process.env.ENTRYPAD_E2E_REUSE === "1";
// Vite run with Node itself, so the tests start with or without pnpm on PATH (`npx playwright test`).
const vite = "node ./node_modules/vite/bin/vite.js";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  // A test that fails and then passes on its retry still fails the run on CI,
  // so a flaky test is seen and fixed rather than hidden by the retry.
  failOnFlakyTests: isCI,
  // On CI the github reporter also writes each failed or flaky test as an annotation on the run,
  // which anyone can read, unlike the job log and the report artefact.
  reporter: isCI ? [["list"], ["html", { open: "never" }], ["github"]] : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: remote ?? `http://localhost:${port}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Tall enough for the whole 30-account board without scrolling.
        viewport: { width: 1280, height: 1100 },
        deviceScaleFactor: 1,
      },
    },
    // Safari's engine, for the public pages a reader lands on, phone-sized cases included, and editing
    // by touch, since iPhones and iPads run WebKit. A test that drives a finger through Chromium's
    // DevTools protocol skips itself here (see Finger.on in finger.ts and touch.spec.ts).
    {
      name: "webkit",
      testMatch: /[\\/](docs|home|launch|share|touch|touchLayout|touchSheets|touchText|touchFindings|entryForm)\.spec\.ts$/,
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1280, height: 1100 },
        deviceScaleFactor: 1,
      },
    },
  ],
  webServer: remote
    ? undefined
    : {
        // A profiling build, so the perf tests can read React commit times.
        command: `${vite} build && ${vite} preview --outDir dist-profile --port ${port}`,
        env: { ENTRYPAD_PROFILE: "1" },
        // The front page exists in every build, so a production build can be tested too.
        url: `http://localhost:${port}/`,
        reuseExistingServer: reuse,
        timeout: 120_000,
      },
});
