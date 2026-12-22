const { chromium } = require('playwright');
const gl = require('./software-gl.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await gl.prepare(ctx);
  await ctx.addInitScript(() => localStorage.setItem('isle.motion', '0'));
  const page = await ctx.newPage();
  await page.goto(process.env.E2E_URL + '?debug&renderer=webgl');
  await page.waitForFunction(() => window.__isle?.renderer() && !document.querySelector('.lobby button.primary')?.disabled);
  await page.waitForTimeout(3000);
  const time = async (label, f) => { const t = Date.now(); const b = await f(); console.log(label, Date.now() - t, 'ms', b.length, 'bytes'); return b.toString('base64'); };
  const blank = await time('blank', () => page.screenshot());
  const helper = await time('helper', () => gl.screenshot(page, {}));
  const helper2 = await time('helper again', () => gl.screenshot(page, {}));
  await page.evaluate(() => { window.__e2eGl = 'draw'; window.__isle.renderer().requestRender(); });
  await page.waitForTimeout(8000);
  const real = await time('real', () => page.screenshot());
  const diff = (a, b) => page.evaluate(async ([a, b]) => {
    const px = async (s) => { const i = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()); const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height).data; };
    const [x, y] = [await px(a), await px(b)]; let sum = 0, n = 0;
    for (let i = 0; i < x.length; i += 4) { const d = Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]); sum += d; if (d > 12) n++; }
    return { mean: +(sum / (x.length / 4) / 3).toFixed(3), changed: +(n / (x.length / 4) * 100).toFixed(2) + '%' };
  }, [a, b]);
  console.log('blank vs real', await diff(blank, real));
  console.log('helper vs real', await diff(helper, real));
  console.log('helper again vs real', await diff(helper2, real));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
