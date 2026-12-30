import { expect, test } from "@playwright/test";

test("画面が開き、DB につながる", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "auto-recipe" })).toBeVisible();

  const health = await request.get("/api/health");
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ status: "ok" });
});
