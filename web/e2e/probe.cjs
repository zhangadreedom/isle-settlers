const { chromium } = require('playwright');
const gl = require('./software-gl.cjs');
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await gl.prepare(ctx);
  if (process.env.MOTION === '0') await ctx.addInitScript(() => localStorage.setItem('isle.motion', '0'));
  const page = await ctx.newPage();
  page.setDefaultTimeout(120000);
  await page.goto(process.env.E2E_URL + '?debug&renderer=webgl');
  await page.waitForFunction(() => window.__isle?.renderer() && !document.querySelector('.lobby button.primary')?.disabled);
  await page.click('details.house-rules summary');
  await page.click('.seg >> text=快速');
  const shot = async (label) => {
    const t = Date.now();
    const js = await page.evaluate(async () => {
      const canvas = document.querySelector('canvas'); const g = canvas.getContext('webgl2');
      const out = {};
      for (const k of ['a', 'b']) {
        const t0 = performance.now();
        window.__e2eGl = 'draw'; window.__isle.renderer().requestRender();
        await new Promise((d) => requestAnimationFrame(() => { window.__e2eGl = 'hold'; d(); }));
        const t1 = performance.now();
        g?.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4));
        const t2 = performance.now();
        out[k] = [Math.round(t1 - t0), Math.round(t2 - t1)];
        window.__e2eGl = 'skip';
      }
      window.__e2eGl = 'hold';
      return { out, turn: window.__isle.game()?.view().turn, gl: !!g };
    });
    const t3 = Date.now();
    const b = await page.screenshot();
    const t4 = Date.now();
    await page.evaluate(() => { window.__e2eGl = 'skip'; });
    console.log(label, JSON.stringify(js), 'frames', t3 - t, 'ms; screenshot', t4 - t3, 'ms', b.length);
  };
  await shot('lobby');
  await page.click('text=观战 AI 对局');
  for (const n of [2, 12, 25, 45]) {
    await page.waitForFunction((n) => { const v = window.__isle.game()?.view(); return v && (v.turn >= n || v.winner !== null); }, n);
    await shot('turn>=' + n);
  }
  await page.waitForFunction(() => window.__isle.game().view().winner !== null);
  await page.waitForTimeout(800);
  await shot('gameover');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
