#!/usr/bin/env node
// Compares the site with the live Agenda Wire site, then measures every page at two widths.
import { readFileSync } from "node:fs";
import { DESKTOP, PHONE, run } from "../scripts/drive-lib.mjs";

const REFERENCE = "https://agendawire.app/";
const API = "http://127.0.0.1:28081";
const seed = JSON.parse(readFileSync(new URL("../../../../../seed.json", import.meta.url), "utf8"));
const AXE = readFileSync(new URL("./axe.min.js", import.meta.url), "utf8");
export const PAGES = [
  ["home", "/"], ["network", "/scenario/ca-hsr"], ["how-it-works", "/how-it-works"], ["about", "/about"],
  ["privacy", "/privacy"], ["terms", "/terms"], ["attribution", "/attribution"],
  ["route", "/routes/ca-hsr-phase-1-san-francisco-to-anaheim"], ["published-line", `/services/${seed.line}`],
  ["login", "/login"], ["welcome", `/welcome/${seed.welcome}`], ["not-found", "/no-such-page"],
  ["embed-network", "/embed/scenario/ca-hsr"], ["embed-line", `/embed/services/${seed.line}`],
  ["my-authoring", "/authoring", true], ["my-line", `/authoring/services/${seed.line}`, true],
  ["edit-line", `/authoring/services/${seed.line}/edit`, true], ["new-line", "/authoring/services/new", true],
  ["my-network", `/authoring/scenarios/${seed.net}`, true], ["edit-network", `/authoring/scenarios/${seed.net}/edit`, true],
  ["new-network", "/authoring/scenarios/new", true], ["account", "/account", true], ["admin", "/admin", true],
];

const measure = () => {
  const visible = (el) => el && el.getClientRects().length > 0;
  const read = (el, keys) => el && Object.fromEntries(keys.map((key) => [key, getComputedStyle(el)[key]]));
  const TEXT = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "color"];
  const nav = [...document.querySelectorAll("header nav a, header a")].find((a) => visible(a) && /^(Agencies|How it works|About)$/.test(a.textContent.trim()));
  const boxed = [...document.querySelectorAll("a, button")].filter(visible).find((el) => {
    const s = getComputedStyle(el);
    return s.height === "32px" && s.borderTopWidth === "1px" && s.backgroundColor === "rgb(255, 255, 255)";
  });
  return {
    "page background": read(document.body, ["backgroundColor"]),
    "main heading": read(document.querySelector("main h1"), TEXT),
    "intro text": read(document.querySelector("main p"), TEXT),
    "section title": read(document.querySelector("main h2"), TEXT),
    header: read(document.querySelector("header"), ["backgroundColor", "height", "borderBottomWidth", "borderBottomColor"]),
    "header link": read(nav, ["fontFamily", "fontSize", "fontWeight", "height", "borderRadius"]),
    "secondary button": read(boxed, ["fontFamily", "fontSize", "fontWeight", "height", "borderRadius", "borderTopColor"]),
  };
};

const pageFacts = () => {
  const fonts = new Set();
  const loose = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (!walker.currentNode.textContent.trim() || el.closest("script,style,.maplibregl-ctrl") || !el.getClientRects().length) continue;
    const family = getComputedStyle(el).fontFamily.split(",")[0].replaceAll('"', "");
    fonts.add(family);
    if (!/^(Inter|Open Sans) Variable$/.test(family)) loose.add(`${el.tagName.toLowerCase()} in ${family}`);
  }
  const root = document.documentElement;
  return {
    fonts: [...fonts], loose: [...loose], background: getComputedStyle(document.body).backgroundColor,
    sideways: root.scrollWidth - root.clientWidth, title: document.title, text: document.body.innerText.trim().length,
    loaded: ["Inter Variable", "Open Sans Variable"].filter((name) => [...document.fonts].some((f) => f.family.replaceAll('"', "") === name && f.status === "loaded")),
  };
};

if (process.argv[1].endsWith("design-match.mjs")) await run("design-match", process.argv.slice(2), async ({ page, webUrl, chapter, goto, shot, check }) => {
  const browser = page.context().browser();
  await chapter("Against the live Agenda Wire site");
  await goto(REFERENCE);
  await page.waitForTimeout(1000);
  const reference = await page.evaluate(measure);
  await shot("agenda-wire");
  await goto(webUrl);
  await page.locator("main h1").waitFor();
  await page.waitForTimeout(1000);
  const site = await page.evaluate(measure);
  await shot("sparks-effect");
  for (const part of Object.keys(reference)) {
    await check(`match-${part.replaceAll(" ", "-")}`, `The ${part} is styled the same as on agendawire.app`, async () => {
      const [want, got] = [reference[part], site[part]];
      if (!want || !got) return { ok: false, detail: `not found on ${want ? "this site" : "Agenda Wire"}` };
      const off = Object.keys(want).filter((key) => want[key] !== got[key]);
      return { ok: off.length === 0, detail: off.length ? off.map((k) => `${k}: ${got[k]}, want ${want[k]}`).join("; ") : `${Object.keys(want).length} properties equal` };
    });
  }

  await chapter("Every page, desktop and phone");
  const login = await (await fetch(`${API}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "verify@example.test", password: "verify-local-only-password" }) })).json();
  const jobs = PAGES.flatMap(([name, path, auth]) => [["desktop", DESKTOP], ["phone", PHONE]].map(([size, viewport]) => ({ name, path, auth, size, viewport })));
  const facts = [];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const context = await browser.newContext({ viewport: job.viewport, isMobile: job.size === "phone", hasTouch: job.size === "phone" });
      if (job.auth) await context.addInitScript(([token, id]) => localStorage.setItem("sparks-effect.auth", JSON.stringify({ token, userId: id })), [login.token, login.user?.id]);
      const tab = await context.newPage();
      const problems = [];
      tab.on("pageerror", (e) => problems.push(`uncaught: ${e.message}`));
      tab.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push(`console: ${m.text().slice(0, 160)}`));
      tab.on("response", (r) => r.status() >= 400 && (r.url().startsWith(webUrl) || r.url().startsWith(API)) && problems.push(`${r.status()} ${r.url().replace(API, "")}`));
      await tab.goto(webUrl + job.path);
      await tab.locator("main, [data-testid=embed-root]").first().waitFor();
      await tab.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
      await tab.waitForTimeout(700);
      const found = await tab.evaluate(pageFacts);
      await tab.evaluate(AXE);
      const axe = await tab.evaluate(() => window.axe.run(document, { runOnly: ["color-contrast"] }));
      const contrast = axe.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(" ")} ${n.any[0]?.data?.contrastRatio}`));
      facts.push({ ...job, ...found, problems, contrast, path_after: new URL(tab.url()).pathname });
      if (process.env.SHOTS) await tab.screenshot({ path: `${process.env.SHOTS}/${job.name}-${job.size}.png`, fullPage: true });
      await context.close();
    }
  }));
  if (process.env.FACTS) (await import("node:fs")).writeFileSync(process.env.FACTS, JSON.stringify(facts, null, 1));
  const bad = (test, say) => { const list = facts.filter(test).map((f) => `${f.name} (${f.size}) ${say(f)}`); return { ok: list.length === 0, detail: list.length ? list.slice(0, 4).join("; ") + (list.length > 4 ? `; ${list.length - 4} more` : "") : `${facts.length} of ${facts.length} page views` }; };
  await check("pages-reached", "Every page opens at its own address with its content", async () => bad((f) => f.path_after !== f.path || f.text < 20, (f) => `ended at ${f.path_after}`));
  await check("pages-fonts", "Every word on every page is in Inter or Open Sans", async () => bad((f) => f.loose.length > 0, (f) => f.loose.join(", ")));
  await check("pages-background", "Every page sits on the shared light grey", async () => bad((f) => f.background !== reference["page background"].backgroundColor, (f) => f.background));
  await check("pages-width", "No page scrolls sideways", async () => bad((f) => f.sideways > 0, (f) => `by ${f.sideways}px`));
  await check("pages-contrast", "All text meets the 4.5:1 contrast guideline (WCAG AA, checked with axe)", async () => bad((f) => f.contrast.length > 0, (f) => f.contrast.slice(0, 3).join(", ")));
  await check("pages-errors", "No page logs an error or gets a failed answer from the API", async () => bad((f) => f.problems.length > 0, (f) => f.problems.join(", ")));
  return "every page measured";
});
