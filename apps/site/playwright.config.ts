import { defineConfig, devices } from "@playwright/test";

const isCI = !!process.env.CI;
// ENTRYPAD_E2E_PORT lets a second checkout (a git worktree) run its own
// server alongside this one.
const port = Number(process.env.ENTRYPAD_E2E_PORT ?? 4173);
// ENTRYPAD_E2E_URL runs the tests against a deployed site instead, e.g. the
// launch suite against https://entrypad.devshroff.com; no local server starts.
const remote = process.env.ENTRYPAD_E2E_URL;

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
    // Safari's engine, for the public pages a reader lands on, phone-sized cases included.
    {
      name: "webkit",
      testMatch: /[\\/](docs|home|launch|share)\.spec\.ts$/,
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
        command: `pnpm exec vite build && pnpm exec vite preview --outDir dist-profile --port ${port}`,
        env: { ENTRYPAD_PROFILE: "1" },
        // The front page exists in every build, so a production build can be tested too.
        url: `http://localhost:${port}/`,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      },
});
