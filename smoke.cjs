const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = [];
  p.on('console', m => { if (['error','warning'].includes(m.type())) errs.push(m.type()+': '+m.text()); });
  p.on('pageerror', e => errs.push('PAGEERROR: '+e.message));
  p.on('requestfailed', r => errs.push('REQFAIL: '+r.url()));
  await p.goto('http://localhost:8765/index.html');
  await p.waitForFunction(() => window.__physio && window.__physio.state().ready, null, { timeout: 60000 }).catch(e => errs.push('NOT READY'));
  await p.waitForTimeout(1500);
  console.log(JSON.stringify(await p.evaluate(() => window.__physio.state())));
  await p.screenshot({ path: 'tests/shots/reception.png' });
  console.log('ERRORS', errs.slice(0, 12));
  await b.close();
})();
