import { defineConfig, devices } from "@playwright/test";

const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: isCI,
  // 1回だけやり直す。やり直して通ったものは、結果に flaky(不安定)と出る
  retries: isCI ? 1 : 0,
  reporter: isCI ? [["list"], ["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // DB を起動し、migrations/ を適用してから、画面を起動する。適用に失敗すると、ここで止まる
    command: "aws amplifygen3 local run",
    url: "http://localhost:3000",
    reuseExistingServer: !isCI,
    timeout: 10 * 60 * 1000, // 初回は、バックエンドのイメージの取得に時間がかかる
    stdout: "pipe",
    // 画面のプログラムは別のまとまりで動くので、先に終了の合図を送って片付けさせる。ないと、テストの後に終わらない
    gracefulShutdown: { signal: "SIGTERM", timeout: 60_000 },
  },
});
