//==========================================================
//
// tests/test-shared-ui-smoke.js
//
// End-to-End Smoke Test for Built Shared UI Bundle (packages/shared-ui/dist)
//
// Validates in headless Chromium:
// 1. Zero uncaught page errors during bootstrap
// 2. window.jarvisCore & window.browserAPI initialize cleanly
// 3. The read-only page agent is discoverable in the web build
// 4. Multi-tab & Private Tab creation work in UI
// 5. Search engine setting changes URL formatting
// 6. Bookmarks & History isolate private browsing tabs
//
//==========================================================

import assert from "assert";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "../packages/shared-ui/dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const safePath = reqPath === "/" ? "/index.html" : reqPath;
      const fullPath = path.resolve(rootDir, "." + safePath);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function runSmokeTest() {
  console.log("--- Starting Shared UI Bundle Smoke Test ---");
  assert(fs.existsSync(path.join(distDir, "index.html")), "packages/shared-ui/dist/index.html must exist");

  const { server, url } = await startStaticServer(distDir);
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.jarvisCore && window.browserAPI));

    await page.click('.nav-link[data-page="food"]');
    await page.waitForSelector("#foodPage:not([hidden])");
    assert.strictEqual(await page.locator(".food-hero").count(), 0);
    assert.strictEqual(await page.locator(".food-category-nav a").count(), 3);
    await page.waitForFunction(
      () => document.querySelectorAll("#foodAvailableOther .available-food-option").length === 3,
    );
    assert.strictEqual(await page.locator("#foodAvailableFruits .available-food-option").count(), 5);
    assert.strictEqual(await page.locator("#foodAvailableVegetables .available-food-option").count(), 5);
    assert.strictEqual(await page.locator("#foodAvailableOther .available-food-option").count(), 3);
    const todayBreakfastRecipe = page.locator(
      "#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-accordion[data-meal='breakfast']",
    );
    const todayRecipeProtein = await todayBreakfastRecipe.getAttribute(
      "data-protein-grams",
    );
    const todayDinnerRecipe = page.locator(
      "#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-accordion[data-meal='dinner']",
    );
    const todayDinnerProtein = await todayDinnerRecipe.getAttribute(
      "data-protein-grams",
    );
    assert.ok(Number(todayRecipeProtein) > 0);
    assert.ok(Number(todayDinnerProtein) > 0);
    assert.strictEqual(await page.inputValue("#breakfastProtein"), todayRecipeProtein);
    assert.strictEqual(await page.textContent("#breakfastProteinLabel"), todayRecipeProtein);
    assert.strictEqual(await page.inputValue("#dinnerProtein"), todayDinnerProtein);
    assert.strictEqual(await page.textContent("#dinnerProteinLabel"), todayDinnerProtein);

    await page.click('[data-add-available-food="bananas"]');
    assert.match(await page.textContent("#availableFruits"), /Bananas/);
    assert.match(await page.textContent("#availableFruits"), /1 count/);
    assert.strictEqual(await page.textContent("#foodProduceCount"), "1 item");
    await page.click('[data-add-available-food="bananas"]');
    assert.match(await page.textContent("#availableFruits"), /2 count/);
    await page.click("[data-remove-produce]");
    assert.strictEqual(await page.textContent("#foodProduceCount"), "0 items");

    await page.click('[data-add-available-food="curd"]');
    assert.match(await page.textContent("#availableOtherFoods"), /Curd/);
    assert.match(await page.textContent("#availableOtherFoods"), /0\.5 kg/);
    await page.click('[data-add-available-food="eggs"]');
    assert.match(await page.textContent("#availableOtherFoods"), /6 count/);
    await page.click('[data-add-available-food="paneer"]');
    assert.match(await page.textContent("#availableOtherFoods"), /0\.25 kg/);
    for (let index = 0; index < 3; index += 1) {
      await page.click("[data-remove-produce]");
    }
    assert.strictEqual(await page.textContent("#foodProduceCount"), "0 items");

    await page.fill("#breakfastFoods", "Eggs and toast");
    await page.fill("#breakfastProtein", "24");
    await page.click('[data-meal-form="breakfast"] button[type="submit"]');
    assert.strictEqual(await page.textContent("#breakfastProteinLabel"), "24");
    assert.strictEqual(
      await page.getAttribute("#proteinPieChart", "data-total"),
      String(24 + Number(todayDinnerProtein)),
    );
    assert.match(await page.getAttribute("#proteinPieChart", "style"), /--food-protein-breakfast/);

    await page.fill("#dinnerFoods", "Paneer and broccoli");
    await page.fill("#dinnerProtein", "30");
    await page.click('[data-meal-form="dinner"] button[type="submit"]');
    assert.strictEqual(await page.textContent("#dinnerProteinLabel"), "30");
    assert.strictEqual(await page.textContent("#breakfastProteinLabel"), "24");
    assert.strictEqual(await page.getAttribute("#proteinPieChart", "data-total"), "54");
    await page.fill("#dinnerFoods", "");
    await page.fill("#dinnerProtein", "0");
    await page.click('[data-meal-form="dinner"] button[type="submit"]');
    assert.strictEqual(await page.inputValue("#dinnerFoods"), "");
    assert.strictEqual(await page.textContent("#dinnerProteinLabel"), "0");
    assert.strictEqual(await page.getAttribute("#proteinPieChart", "data-total"), "24");

    const expectedBreakfastDates = await page.evaluate(() => {
      const monday = new Date();
      monday.setHours(0, 0, 0, 0);
      monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
      return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(monday);
        date.setDate(monday.getDate() + index);
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${date.getFullYear()}-${month}-${day}`;
      });
    });
    await page.waitForFunction(
      () => document.querySelectorAll("#breakfastWeekPlan .food-day-plan").length === 7,
    );
    assert.strictEqual(
      await page.locator("#breakfastWeekPlan .food-recipe-accordion").count(),
      14,
    );
    assert.match(await page.locator("#breakfastFoodPlan > summary").innerText(), /Food plan/);
    assert.deepStrictEqual(
      await page.locator("#breakfastWeekPlan .food-day-plan").evaluateAll((cards) =>
        cards.map((card) => card.dataset.date),
      ),
      expectedBreakfastDates,
    );
    assert.strictEqual(await page.locator("#generateBreakfastWeekBtn").count(), 0);
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-day-plan")
        .evaluateAll((days) =>
          days.map((day) => Number(day.dataset.proteinGrams)),
        ),
      [28, 32, 25, 36, 28, 32, 41],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='breakfast'] .food-recipe-heading strong")
        .allTextContents(),
      [
        "Banana & Curd Breakfast Bowl",
        "Spinach & Tomato Egg Scramble",
        "Mango Curd Smoothie Bowl",
        "Paneer & Spinach Skillet",
        "Apple & Strawberry Curd Bowl",
        "Broccoli & Egg Breakfast Skillet",
        "Carrot Paneer Breakfast Hash",
      ],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='dinner'] .food-recipe-heading strong")
        .allTextContents(),
      [
        "Paneer, Spinach & Tomato Skillet",
        "Broccoli & Egg Dinner Bowl",
        "Carrot Paneer Curry Bowl",
        "Spinach Tomato Egg Curry",
        "Paneer & Broccoli Skillet",
        "Egg & Carrot Veggie Pan",
        "Paneer & Spinach Curd Bowl",
      ],
    );
    const expectedMealPlanDateLabels = await page.evaluate((dates) => {
      const dateFormatter = new Intl.DateTimeFormat(undefined, {
        weekday: "long",
        month: "short",
        day: "numeric",
      });
      return dates.map((dateKey) => {
        const [year, month, day] = dateKey.split("-").map(Number);
        return dateFormatter.format(new Date(year, month - 1, day));
      });
    }, expectedBreakfastDates);
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-day-date")
        .allTextContents(),
      expectedMealPlanDateLabels,
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='breakfast']")
        .evaluateAll((meals) =>
          meals.map((meal) => Number(meal.dataset.proteinGrams)),
        ),
      [7, 14, 7, 20, 6, 16, 21],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='dinner']")
        .evaluateAll((meals) =>
          meals.map((meal) => Number(meal.dataset.proteinGrams)),
        ),
      [21, 18, 18, 16, 22, 16, 20],
    );
    const mealProteinLabelColors = await page
      .locator(
        "#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-meal-label",
      )
      .evaluateAll((labels) =>
        labels.map((label) => getComputedStyle(label).color),
      );
    assert.notStrictEqual(mealProteinLabelColors[0], mealProteinLabelColors[1]);
    const todayMealLabels = await page
      .locator("#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-meal-label")
      .allTextContents();
    assert.match(todayMealLabels[0], /^Breakfast · ~\d+ g protein$/);
    assert.match(todayMealLabels[1], /^Dinner · ~\d+ g protein$/);
    assert.strictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-heading strong")
        .first()
        .evaluate((title) => getComputedStyle(title).whiteSpace),
      "nowrap",
    );
    assert.match(await page.textContent("#breakfastWeekPlan"), /Banana & Curd Breakfast Bowl/);
    assert.match(await page.textContent("#breakfastWeekPlan"), /Carrot Paneer Breakfast Hash/);
    assert.match(await page.textContent("#breakfastWeekPlan"), /Paneer, Spinach & Tomato Skillet/);
    assert.match(await page.textContent("#breakfastWeekPlan"), /Paneer & Spinach Curd Bowl/);
    assert.strictEqual(await page.locator("#breakfastWeekPlan .food-recipe-food-icon[role='img']").count(), 42);
    assert.strictEqual(await page.locator("#breakfastWeekPlan .food-recipe-accordion[open]").count(), 1);
    assert.strictEqual(await page.locator("#breakfastWeekPlan .food-recipe-chevron").count(), 0);
    assert.match(
      await page.locator("#breakfastWeekPlan .food-recipe-accordion[open] .food-recipe-method-title").innerText(),
      /How to cook/,
    );
    assert.match(await page.textContent("#breakfastWeekRange"), /–/);
    const firstBreakfastPlan = page.locator(
      `#breakfastWeekPlan .food-day-plan[data-date="${expectedBreakfastDates[0]}"]`,
    );
    const firstBreakfastMeal = firstBreakfastPlan.locator(
      ".food-recipe-accordion[data-meal='breakfast']",
    );
    await firstBreakfastMeal.locator("summary").click();
    assert.strictEqual(await firstBreakfastMeal.evaluate((details) => details.open), true);
    assert.strictEqual(
      await firstBreakfastMeal.locator(".food-recipe-ingredient").count(),
      3,
    );
    assert.match(await firstBreakfastMeal.textContent(), /How to cook/);
    const firstDinnerMeal = firstBreakfastPlan.locator(
      ".food-recipe-accordion[data-meal='dinner']",
    );
    await firstDinnerMeal.locator("summary").click();
    assert.strictEqual(await firstDinnerMeal.evaluate((details) => details.open), true);
    assert.match(await firstDinnerMeal.textContent(), /How to cook/);
    await page.locator("#breakfastFoodPlan > summary").click();
    assert.strictEqual(await page.locator("#breakfastFoodPlan").evaluate((details) => details.open), false);
    await page.locator("#breakfastFoodPlan > summary").click();
    assert.strictEqual(await page.locator("#breakfastFoodPlan").evaluate((details) => details.open), true);

    await page.fill("#produceName", "Spinach");
    assert.strictEqual(await page.inputValue("#produceType"), "vegetable");
    assert.strictEqual(await page.inputValue("#produceUnit"), "kg");
    assert.strictEqual(await page.inputValue("#produceQuantity"), "0.25");
    await page.fill("#produceName", "Apples");
    assert.strictEqual(await page.inputValue("#produceType"), "fruit");
    assert.strictEqual(await page.inputValue("#produceUnit"), "count");
    await page.fill("#produceName", "Curd");
    assert.strictEqual(await page.inputValue("#produceType"), "other");
    assert.strictEqual(await page.inputValue("#produceUnit"), "kg");
    assert.strictEqual(await page.inputValue("#produceQuantity"), "0.5");
    await page.fill("#produceName", "Apples");
    await page.fill("#produceQuantity", "3");
    await page.click('#produceForm button[type="submit"]');
    assert.strictEqual(await page.textContent("#foodProduceCount"), "1 item");
    assert.match(await page.textContent("#availableFruits"), /Apples/);
    assert.match(await page.textContent("#availableFruits"), /3 count/);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileFoodLayout = await page.evaluate(() => {
      const foodPage = document.getElementById("foodPage");
      return {
        scrollWidth: foodPage.scrollWidth,
        clientWidth: foodPage.clientWidth,
        categoryScroller: getComputedStyle(document.querySelector(".food-category-nav")).overflowX,
      };
    });
    assert(mobileFoodLayout.scrollWidth <= mobileFoodLayout.clientWidth + 1, "Food page should not overflow horizontally on mobile");
    assert.strictEqual(mobileFoodLayout.categoryScroller, "auto");
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.click('[data-page="agent"]');
    await page.waitForFunction(() =>
      !document.getElementById("browserPage").hidden &&
      !document.getElementById("browserAssistantPanel").hidden,
    );
    assert.strictEqual(await page.getAttribute('[data-page="agent"]', "aria-current"), "page");

    await page.setViewportSize({ width: 722, height: 800 });
    const mobileAgentLayout = await page.evaluate(() => {
      const browser = document.getElementById("browser");
      const panel = document.getElementById("browserAssistantPanel");
      const layout = document.getElementById("layout");
      return {
        browserDisplay: getComputedStyle(browser).display,
        browserRect: browser.getBoundingClientRect().toJSON(),
        panelRect: panel.getBoundingClientRect().toJSON(),
        layoutRect: layout.getBoundingClientRect().toJSON(),
        browserPagePaddingBottom: parseFloat(getComputedStyle(document.querySelector(".browser-page")).paddingBottom),
      };
    });
    assert.notStrictEqual(mobileAgentLayout.browserDisplay, "none");
    assert(mobileAgentLayout.browserRect.width > 0, "The website stays visible to the left of the agent");
    assert(mobileAgentLayout.panelRect.width > 0);
    assert(mobileAgentLayout.browserRect.left < mobileAgentLayout.panelRect.left);
    assert(mobileAgentLayout.panelRect.right <= mobileAgentLayout.layoutRect.right + 1);
    assert(mobileAgentLayout.browserPagePaddingBottom >= 72, "Browser content clears the fixed bottom navigation");
    await page.setViewportSize({ width: 1280, height: 800 });

    // Switch to Browser page
    await page.click('[data-page="browser"]');
    await page.waitForSelector("#browserPage:not([hidden])");
    await page.click("#browserCaptureButton");
    await page.waitForSelector("#captureOcrPanel:not([hidden])");
    assert.match(await page.textContent(".capture-ocr-footer"), /OCR runs locally/);
    assert.match(await page.textContent("#captureFooterStatus"), /Ready/);
    assert.strictEqual(await page.isHidden("#captureCancelBtn"), true);

    // Verify default tab exists
    const initialTabCount = await page.locator("#tabs .browser-tab").count();
    assert(initialTabCount >= 1, "Expected at least 1 initial tab");

    // Open a private tab via UI button
    await page.click('[data-browser-tool="private"]');
    await page.waitForSelector("#tabs .browser-tab.is-private");

    // Navigate in private tab and confirm history does NOT record private URL
    await page.evaluate(async () => {
      await window.navigate("https://private-only.example.com");
    });
    const historyUrls = await page.evaluate(() => window.jarvisCore.history.getAll().map((h) => h.url));
    assert.strictEqual(
      historyUrls.includes("https://private-only.example.com"),
      false,
      "Private tab navigation must not be saved to history",
    );

    // Open Browser Settings dialog and switch search engine to DuckDuckGo
    await page.click('[data-browser-tool="settings"]');
    await page.waitForSelector("#browserSettingsDialog[open]");
    await page.selectOption("#settingSearchEngine", "duckduckgo");
    await page.click('#browserSettingsForm button[type="submit"]');
    const formatted = await page.evaluate(() => window.formatURL("cross platform browser"));
    assert.strictEqual(formatted, "https://duckduckgo.com/?q=cross%20platform%20browser");

    // Check Downloads panel opens cleanly
    await page.click('[data-browser-tool="downloads"]');
    await page.waitForSelector("#browserUtilityPanel:not([hidden])");
    const panelTitle = await page.textContent("#utilityPanelTitle");
    assert.strictEqual(panelTitle, "Downloads");

    // Check Find-in-Page bar toggles cleanly
    await page.click("#browserFindButton");
    await page.waitForSelector("#browserFindBar:not([hidden])");
    await page.click("#browserFindCloseBtn");
    await page.waitForSelector("#browserFindBar[hidden]", { state: "attached" });

    assert.strictEqual(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
    console.log("  PASSED Shared UI Bundle Smoke Test (0 page errors)");
  } finally {
    await browser.close();
    server.close();
  }
}

runSmokeTest().catch((err) => {
  console.error("Shared UI smoke test failed:", err);
  process.exit(1);
});
