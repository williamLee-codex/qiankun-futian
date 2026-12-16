// Run with FARM_B10_PLAYWRIGHT pointing to the local playwright-core entry.
import assert from "node:assert/strict";
import { createServer as createPortProbe } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createServer } from "vite";

const chromiumPath = process.env.FARM_B10_PLAYWRIGHT;
assert(chromiumPath, "FARM_B10_PLAYWRIGHT is required");
const { chromium } = await import(pathToFileURL(resolve(chromiumPath)).href);
const probe = createPortProbe();
await new Promise((ok, fail) => probe.once("error", fail).listen(0, "127.0.0.1", ok));
const portHint = probe.address().port;
await new Promise((ok, fail) => probe.close(error => error ? fail(error) : ok()));
process.env.PORT = String(portHint);
process.env.BASE_PATH = "/";
const app = await createServer({ configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
  server: { host: "127.0.0.1", port: portHint, hmr: false } });
let browser;
try {
  await app.listen();
  const { port } = app.httpServer.address();
  const origin = "http://127.0.0.1:" + port;
  browser = await chromium.launch({ executablePath: process.env.FARM_B10_CHROME, headless: true });
  for (const [label, viewport] of [["desktop", { width: 1366, height: 768 }], ["mobile", { width: 393, height: 852 }]]) {
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const visit = async scenario => {
      const response = await page.goto(origin + "/qa/b10-interface-fixture.html?scenario=" + scenario);
      assert(response.ok(), "local browser fixture unavailable");
    };
    await visit("shops");
    const fruit = page.getByRole("region", { name: "仙果寶閣", exact: true });
    await fruit.waitFor();
    assert.equal(await fruit.getAttribute("data-layout"), label);
    await fruit.getByLabel("靈獸糧 數量").fill("2");
    await fruit.getByRole("button", { name: "兌換 靈獸糧" }).click();
    await fruit.getByRole("status").filter({ hasText: /已兌換.*靈獸糧/ }).waitFor();
    await page.getByRole("tab", { name: "仙緣珍藏" }).click();
    const treasure = page.getByRole("region", { name: "仙緣珍藏", exact: true });
    await treasure.getByRole("button", { name: "02 放入第 2 位" }).click();
    await treasure.getByRole("status").filter({ hasText: /已將 02/ }).waitFor();
    await treasure.getByRole("button", { name: "撤除第 1 位" }).click();
    await treasure.getByRole("status").filter({ hasText: /已撤除第 1 位/ }).waitFor();

    await visit("merit");
    const hall = page.getByRole("dialog", { name: "功德殿" });
    await hall.getByRole("button", { name: "功德捐獻" }).click();
    assert.equal(await hall.getByRole("button", { name: "功德捐獻" }).getAttribute("aria-pressed"), "true");
    await hall.getByRole("button", { name: "功德獎勵" }).click();
    await hall.getByRole("button", { name: "查看功德專屬陳設" }).click();
    const furnishings = hall.getByRole("group", { name: "功德專屬陳設圖鑑" });
    await furnishings.getByRole("button", { name: "下一頁" }).click();
    await furnishings.getByText("2／3", { exact: true }).waitFor();
    await furnishings.getByRole("button", { name: "返回功德獎勵" }).click();
    await hall.getByRole("button", { name: "關閉功德殿" }).click();
    await hall.waitFor({ state: "hidden" });

    await visit("tasks");
    const weekly = page.getByRole("region", { name: "每週任務" });
    await weekly.getByRole("button", { name: "領取每週全完成獎勵" }).click();
    await weekly.getByRole("button", { name: "已領取" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("B10_INTERFACE_PASS viewport=" + label + " fruitOrder=true treasurePlaceRemove=true meritTabsGallery=true weeklyClaim=true");
    await page.close();
  }
} finally {
  if (browser) await browser.close();
  await app.close();
}