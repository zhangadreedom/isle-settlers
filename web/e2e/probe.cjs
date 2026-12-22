const { chromium } = require('playwright');
const gl = require('./software-gl.cjs');
(async () => {
  for (const [motion, dsf] of [['1', 1], ['0', 1]]) {
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: dsf });
    await gl.prepare(ctx);
    await ctx.addInitScript((m) => localStorage.setItem('isle.motion', m), motion);
    const page = await ctx.newPage();
    await page.goto(process.env.E2E_URL + '?debug&renderer=webgl');
    await page.waitForFunction(() => window.__isle?.renderer() && !document.querySelector('.lobby button.primary')?.disabled);
    await page.click('details.house-rules summary');
    await page.click('.seg >> text=快速');
    await page.click('text=观战 AI 对局');
    await page.waitForFunction(() => window.__isle.game()?.view().turn >= 3, null, { timeout: 120000 });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
    const r = await page.evaluate(async () => {
      let frames = 0, on = true, versions = 0, last = -1, longest = 0, prev = performance.now();
      const tick = (t) => { frames++; const n = performance.now(); longest = Math.max(longest, n - prev); prev = n; const v = window.__isle.game().legal().version; if (v !== last) { versions++; last = v; } if (on) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      await new Promise((f) => setTimeout(f, 12000)); on = false;
      return { frames, versions, longest: Math.round(longest) };
    });
    const { profile } = await cdp.send('Profiler.stop');
    const self = new Map(); const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    profile.samples.forEach((id, i) => { const c = byId.get(id).callFrame; const k = `${c.functionName}@${c.url.split('/').pop()}:${c.lineNumber}:${c.columnNumber}`; self.set(k, (self.get(k) || 0) + dt[i] / 1000); });
    console.log(JSON.stringify({ motion, dsf, ...r }));
    console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `  ${Math.round(v)}ms ${k}`).join('\n'));
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
