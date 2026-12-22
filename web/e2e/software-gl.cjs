// Machines without a GPU (such as CI runners) draw WebGL on the CPU: one frame
// of this board takes about 2 seconds there, and a whole game never finishes in
// time. With E2E_SOFTWARE_GL=1 the scripts skip the GPU draw calls between
// screenshots and draw real frames only while taking one. Everything else runs
// as usual: rules, UI, animations, picking and the renderer's own code.
const ON = process.env.E2E_SOFTWARE_GL === '1';

/** Prepares a page or browser context; call it before the first `goto`. */
async function prepare(target) {
  if (!ON) return;
  await target.addInitScript(() => {
    window.__e2eDraw = false;
    const proto = WebGL2RenderingContext.prototype;
    for (const name of ['drawArrays', 'drawElements', 'drawRangeElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = proto[name];
      proto[name] = function (...args) {
        if (window.__e2eDraw) draw.apply(this, args);
      };
    }
  });
}

/** `page.screenshot(options)` with the 3D board drawn. */
async function screenshot(page, options) {
  if (!ON) return page.screenshot(options);
  await page.evaluate(async () => {
    window.__e2eDraw = true;
    const renderer = window.__isle?.renderer();
    if (!renderer) return;
    renderer.requestRender();
    // The first callback may run before the queued frame, the second runs after it.
    for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
  });
  try {
    return await page.screenshot(options);
  } finally {
    await page.evaluate(() => {
      window.__e2eDraw = false;
    });
  }
}

module.exports = { prepare, screenshot };
