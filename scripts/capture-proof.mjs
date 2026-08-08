import { chromium } from "playwright";
import { mkdir, rename } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { createReadStream, existsSync } from "node:fs";

const root = process.cwd();
const dist = join(root, "dist");
const proof = join(root, "proof");

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".webm": "video/webm",
};

function serveStatic() {
  const server = createServer((req, res) => {
    const raw = decodeURIComponent(req.url.split("?")[0]);
    const file = join(dist, raw === "/" ? "index.html" : raw);
    const target = existsSync(file) ? file : join(dist, "index.html");
    res.setHeader("Content-Type", types[extname(target)] || "application/octet-stream");
    createReadStream(target).pipe(res);
  });
  return new Promise((resolve) => server.listen(4177, "127.0.0.1", () => resolve(server)));
}

async function poseGameplay(page) {
  await page.evaluate(() => {
    window.__carom.reset({ seed: 42 });
    window.__carom.startMatch("versus");
    window.__carom.serve();
    window.__carom.setPaddle("left", { cy: 360, vy: 720 });
    window.__carom.setPaddle("right", { cy: 360, vy: -720 });
    window.__carom.setBall(0, { x: 80, y: 340, vx: -650, vy: 70, spin: 0 });
    window.__carom.step(8);
    window.__carom.setPaddle("left", { vy: 0 });
    window.__carom.step(72);
  });
}

await mkdir(proof, { recursive: true });
const server = await serveStatic();
const browser = await chromium.launch({ args: ["--no-sandbox"] });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await page.goto("http://127.0.0.1:4177/", { waitUntil: "networkidle" });
  await page.waitForFunction(() => !!window.__carom);
  await page.screenshot({ path: join(proof, "title.png") });

  await poseGameplay(page);
  await page.screenshot({ path: join(proof, "gameplay.png") });

  await page.evaluate(() => {
    window.__carom.setScore(10, 8);
    window.__carom.setPaddle("right", { cy: 360, vy: 0 });
    window.__carom.setBall(0, { x: 1260, y: 360, vx: 700, vy: 0, spin: 0 });
    window.__carom.step(8);
  });
  await page.screenshot({ path: join(proof, "game-over.png") });
  await page.close();

  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    recordVideo: { dir: proof, size: { width: 1280, height: 720 } },
  });
  const videoPage = await context.newPage();
  await videoPage.goto("http://127.0.0.1:4177/", { waitUntil: "networkidle" });
  await videoPage.waitForFunction(() => !!window.__carom);
  await poseGameplay(videoPage);
  await videoPage.evaluate(() => window.__carom.setAutoStep(true));
  await videoPage.waitForTimeout(4200);
  const video = videoPage.video();
  await videoPage.close();
  await context.close();
  await rename(await video.path(), join(proof, "rally.webm"));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
