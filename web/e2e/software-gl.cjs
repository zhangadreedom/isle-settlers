// Machines without a GPU (such as CI runners) draw WebGL on the CPU: one frame
// of this board takes about 2 seconds there, and a whole game never finishes in
// time. With E2E_SOFTWARE_GL=1 the scripts skip the calls that paint pixels and
// paint one real frame for each screenshot. Everything else runs as usual:
// rules, UI, animations, picking and the renderer's own code.
const ON = process.env.E2E_SOFTWARE_GL === '1';

/** Prepares a page or browser context; call it before the first `goto`. */
async function prepare(target) {
  if (!ON) return;
  await target.addInitScript(() => {
    // 'skip': nothing is painted. 'draw': real frames. 'hold': no frames at all, so
    // the canvas keeps showing the last real one while the picture is taken.
    window.__e2eGl = 'skip';
    const proto = WebGL2RenderingContext.prototype;
    // Clears and blits count too: left in, they pile up faster than the CPU can
    // paint them, and the next screenshot waits for the whole queue.
    const painting = [
      'drawArrays', 'drawElements', 'drawRangeElements', 'drawArraysInstanced', 'drawElementsInstanced',
      'clear', 'clearBufferfv', 'clearBufferiv', 'clearBufferuiv', 'clearBufferfi', 'blitFramebuffer',
    ];
    for (const name of painting) {
      const paint = proto[name];
      proto[name] = function (...args) {
        if (window.__e2eGl === 'draw') paint.apply(this, args);
      };
    }
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      raf(function run(time) {
        if (window.__e2eGl === 'hold') raf(run);
        else callback(time);
      });
  });
}

/** `page.screenshot(options)` with one real frame of the 3D board. */
async function screenshot(page, options) {
  if (!ON) return page.screenshot(options);
  await page.evaluate(async () => {
    const renderer = window.__isle?.renderer();
    if (!renderer) return;
    window.__e2eGl = 'draw';
    renderer.requestRender();
    // Runs right after the renderer's own callback, in the same frame.
    await new Promise((done) =>
      requestAnimationFrame(() => {
        window.__e2eGl = 'hold';
        done();
      }),
    );
  });
  try {
    return await page.screenshot(options);
  } finally {
    await page.evaluate(() => {
      window.__e2eGl = 'skip';
    });
  }
}

module.exports = { prepare, screenshot };
