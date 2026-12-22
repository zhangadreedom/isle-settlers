// node compare.cjs <case> : draws every scene with each build and compares the pixels.
// before vs before-again shows the noise; before vs after is the result; `broken` must differ.
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const [scenario, players = '4', mode = 'glb', extra = ''] = process.argv[2].split(':');
const DIST = path.resolve(process.argv[3]); const OUT = path.resolve(process.argv[4]);
fs.mkdirSync(OUT, { recursive: true });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (mode === 'fallback' && p.endsWith('.glb')) return res.writeHead(404).end();
  const f = path.join(DIST, p.endsWith('/') ? p + 'index.html' : p);
  fs.readFile(f, (e, d) => (e ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }).end(d)));
});
const webgpu = extra === 'webgpu';
(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const args = webgpu ? ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist'] : [];
  const browser = await chromium.launch(webgpu ? { channel: 'chromium', args } : { args });
  const run = async (build) => {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.log(build, 'pageerror', e.message));
    page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/toNonIndexed|404/.test(m.text()) && console.log(build, m.text().slice(0, 200)));
    const u = `http://127.0.0.1:${server.address().port}/${build}/?scenario=${scenario}&players=${players}${webgpu ? '&webgpu' : ''}${extra === 'themes' ? '&themes' : ''}`;
    await page.goto(u);
    await page.waitForFunction(() => window.draw || window.failures.length, null, { timeout: 120000, polling: 200 });
    const shots = {};
    const names = await page.evaluate(() => { if (window.failures.length) throw new Error(window.failures.join('\n')); return window.scenes; });
    const backend = await page.evaluate(() => window.backend);
    for (const [i, n] of names.slice(0, webgpu ? 1 : undefined).entries()) {
      if (!webgpu) { shots[n] = await page.evaluate((k) => window.draw(k), i); continue; }
      const calls = await page.evaluate((k) => window.drawSettled(k), i);
      shots[n] = 'data:image/png;base64,' + (await page.screenshot()).toString('base64');
      console.log(build, n, 'draw calls', calls);
    }
    const bad = await page.evaluate(() => window.failures); if (bad.length) throw new Error(bad.join('\n'));
    await page.close();
    return { shots, backend };
  };
  const builds = ['before', 'before', 'after'].concat(fs.existsSync(path.join(DIST, 'broken')) ? ['broken'] : []);
  const res = []; for (const b of builds) { const t = Date.now(); res.push(await run(b)); console.log(b, res.at(-1).backend, Object.keys(res.at(-1).shots).length, 'scenes', Date.now() - t, 'ms'); }
  const page = await browser.newPage();
  const diff = (a, b) => page.evaluate(async ([x, y]) => {
    const px = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = new OffscreenCanvas(i.width, i.height); const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
    const [p, q] = [await px(x), await px(y)]; let n = 0, max = 0; const colors = new Set();
    for (let i = 0; i < p.length; i += 4) { const d = Math.max(Math.abs(p[i] - q[i]), Math.abs(p[i + 1] - q[i + 1]), Math.abs(p[i + 2] - q[i + 2]), Math.abs(p[i + 3] - q[i + 3])); if (d) n++; if (d > max) max = d; colors.add((p[i] << 16) | (p[i + 1] << 8) | p[i + 2]); }
    return { n, max, total: p.length / 4, colors: colors.size };
  }, [a, b]);
  let failed = 0, brokenSeen = 0;
  for (const n of Object.keys(res[0].shots)) {
    const base = res[0].shots[n];
    const noise = await diff(base, res[1].shots[n]); const real = await diff(base, res[2].shots[n]);
    let line = `RESULT ${process.argv[2]} ${n}: noise ${noise.n}px, after ${real.n}px (max ${real.max}) of ${real.total}, ${real.colors} colors`;
    if (res[3]) { const br = await diff(base, res[3].shots[n]); line += `, broken ${br.n}px`; if (br.n) brokenSeen++; }
    console.log(line);
    if (real.n > noise.n || real.colors < 500) failed++;
    const save = (k, tag) => fs.writeFileSync(path.join(OUT, `${process.argv[2].replace(/:/g, '-')}-${n}-${tag}.png`), Buffer.from(res[k].shots[n].split(',')[1], 'base64'));
    save(0, 'before'); save(2, 'after');
  }
  if (res[3]) console.log('SENSITIVITY broken build differs in', brokenSeen, 'scenes');
  await browser.close(); server.close();
  if (failed || (res[3] && !brokenSeen)) { console.log('FAILED', failed); process.exit(1); }
  console.log('ALL SAME');
})().catch((e) => { console.error(e); process.exit(1); });
