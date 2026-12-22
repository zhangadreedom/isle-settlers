const { chromium } = require('playwright');
(async () => {
  for (const [motion, dsf, w, h] of [['1', 1, 1440, 900], ['0', 1, 1440, 900], ['0', 0.5, 1440, 900], ['0', 0.25, 1440, 900]]) {
    const browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf });
    await ctx.addInitScript((m) => localStorage.setItem('isle.motion', m), motion);
    const page = await ctx.newPage();
    const t0 = Date.now();
    await page.goto(process.env.E2E_URL + '?debug&renderer=webgl');
    await page.waitForFunction(() => window.__isle?.renderer());
    await page.waitForFunction(() => !document.querySelector('.lobby button.primary')?.disabled);
    const ready = Date.now() - t0;
    await page.waitForTimeout(3000);
    const r = await page.evaluate(async () => {
      const r = window.__isle.renderer();
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const idle0 = r.renderer?.info?.render?.frame ?? r.renderer?.info?.frame;
      await new Promise((f) => setTimeout(f, 4000));
      const idle1 = r.renderer?.info?.render?.frame ?? r.renderer?.info?.frame;
      const times = [];
      for (let i = 0; i < 12; i++) {
        const a = performance.now();
        r.requestRender();
        await new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
        times.push(Math.round(performance.now() - a));
      }
      return { gl: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), idleFrames: idle1 - idle0, times, tris: r.renderer?.info?.render?.triangles, calls: r.renderer?.info?.render?.drawCalls };
    });
    console.log(JSON.stringify({ motion, dsf, ready, ...r }));
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
