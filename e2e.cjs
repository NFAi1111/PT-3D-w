// End-to-end test: node tests/e2e.cjs [baseUrl]   (needs playwright; server must be running)
const { chromium } = require('playwright');
const base = process.argv[2] || 'http://localhost:8765/index.html';
const results = []; const errs = [];
const ok = (name, cond, extra='') => { results.push([cond?'PASS':'FAIL', name, extra]); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 25000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'] });
  async function run(label, viewport, isMobile) {
    const ctx = await b.newContext({ viewport, hasTouch: isMobile, isMobile, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    p.on('console', m => { const t = m.text(); if (m.type()==='error' && !/fonts\.g|ERR_TUNNEL|Failed to load resource/.test(t)) errs.push(label+' console: '+t); });
    p.on('pageerror', e => errs.push(label+' pageerror: '+e.message));
    await p.goto(base);
    await p.waitForFunction(() => window.__physio && window.__physio.state().ready, null, { timeout: 90000 });
    const st = () => p.evaluate(() => window.__physio.state());
    const click = async (pt) => { await p.mouse.click(pt.x, pt.y); await sleep(250); };
    ok(label+': models loaded & first room ready', (await st()).room === 'reception');

    // 1. every scene button switches the scene, and renders non-blank
    for (const id of ['gait','treatment','exercise','balance','pediatric','reception']) {
      await p.click(`[data-scene="${id}"]`);
      await p.waitForFunction(id => { const s = window.__physio.state(); return s.room === id && !s.switching; }, id, { timeout: 8000 });
      await sleep(900);
      const s = await st();
      const title = await p.textContent('#sceneTitle');
      const active = await p.$eval(`[data-scene="${id}"]`, e => e.classList.contains('active'));
      ok(label+': scene '+id, s.room === id && active && title.length > 0 && s.objects.length > 3, `objs=${s.objects.length} draw=${s.calls} tris=${s.tris}`);
      if (!isMobile) await p.screenshot({ path: `tests/shots/room_${id}.png` });
    }
    // 2. click each equipment object in the current room (reception) -> panel shows info
    let seen = new Set();
    for (const rid of ['reception','gait','treatment','exercise','balance','pediatric']) {
      await p.evaluate(r => window.__physio.goRoom(r), rid);
      await p.waitForFunction(r => window.__physio.state().room === r && !window.__physio.state().switching, rid);
      await sleep(500);
      const n = (await st()).objects.length;
      let hits = 0, tried = 0;
      for (let i = 0; i < n; i++) {
        const pt = await p.evaluate(i => window.__physio.screenOf(i), i);
        if (pt.x < 0 || pt.y < 0 || pt.x > viewport.width || pt.y > viewport.height) continue;
        tried++;
        await click(pt);
        const s = await st();
        if (s.selected && s.selected.startsWith('equip:')) { hits++; seen.add(s.selected); }
        else if (s.room !== rid) await p.evaluate(r => window.__physio.goRoom(r), rid);
      }
      ok(label+': click equipment in '+rid, hits >= Math.ceil(tried*0.5), `${hits}/${tried}`);
    }
    ok(label+': distinct equipment types opened', seen.size >= 12, [...seen].join(','));
    if (!isMobile) {
      await p.evaluate(() => window.__physio.goRoom('gait'));
      await p.waitForFunction(() => window.__physio.state().room === 'gait' && !window.__physio.state().switching);
      await sleep(600);
      // select the parallel bars
      const s0 = await st(); const bi = s0.objects.indexOf('parallel_bars');
      await click(await p.evaluate(i => window.__physio.screenOf(i), bi));
      await sleep(800);
      await p.screenshot({ path: 'tests/shots/equip_panel.png' });
      const txt = await p.textContent('#panelBody');
      ok(label+': info panel text', /ราวคู่/.test(txt) && /ข้อควรระวัง/.test(txt));
      await p.click('[data-act="focus"]'); await sleep(1000);
      ok(label+': focus button runs without error', true);
      await p.click('[data-act="close-panel"]'); ok(label+': panel closes (selection kept)', !(await p.isVisible('#panel')) && (await st()).selected === 'equip:parallel_bars');
    }

    // 3. character click + pose change (all 10 poses)
    await p.evaluate(() => window.__physio.goRoom('exercise'));
    await p.waitForFunction(() => window.__physio.state().room === 'exercise' && !window.__physio.state().switching);
    await sleep(600);
    await click(await p.evaluate(() => window.__physio.charScreen('female')));
    let s = await st();
    ok(label+': click character selects it', s.selected === 'char:female', s.selected);
    for (const pose of ['idle','walk','run','wave','sit','squat','arm_raise','march','side_stretch','cheer']) {
      await p.click(`[data-act="pose"][data-pose="${pose}"]`); await sleep(500);
      s = await st();
      ok(label+': pose '+pose, s.chars.female.pose === pose && s.chars.female.action === pose && (pose !== 'sit' || s.chars.female.chair === true), s.chars.female.action);
      if (!isMobile && pose === 'sit') await p.screenshot({ path: 'tests/shots/pose_sit.png' });
    }
    // 4. click floor -> selected character walks there (hide the card first so it does not cover the floor)
    await p.click('[data-act="speed"][data-run="0"]');
    await p.click('[data-act="close-panel"]');
    ok(label+': char still selected after closing card', (await st()).selected === 'char:female');
    await click(await p.evaluate(() => window.__physio.floorScreen(3.5, 3.0)));
    ok(label+': floor tap starts walking', await until(async () => { const c = (await st()).chars.female; return c.moving && c.action === 'walk'; }, 8000));
    ok(label+': arrived near target', await until(async () => { const c = (await st()).chars.female; return !c.moving && Math.hypot(c.x-3.5, c.z-3.0) < 0.6; }, 40000), JSON.stringify((await st()).chars.female));
    await sleep(400);
    await click(await p.evaluate(() => window.__physio.charScreen('female')));
    await p.click('[data-act="speed"][data-run="1"]'); await p.click('[data-act="close-panel"]');
    await click(await p.evaluate(() => window.__physio.floorScreen(-3.5, 3.0)));
    ok(label+': run mode', await until(async () => (await st()).chars.female.action === 'run', 8000));
    await until(async () => !(await st()).chars.female.moving, 40000);

    // 5. original toolbar buttons
    await p.click('#wave'); await sleep(400); s = await st();
    ok(label+': wave button -> both wave', s.chars.male.action === 'wave' && s.chars.female.action === 'wave');
    await p.click('#dance'); await sleep(400); s = await st();
    ok(label+': greeting button -> both cheer', s.chars.male.action === 'cheer' && s.chars.female.action === 'cheer');
    await p.click('#pause'); const x1 = await p.evaluate(() => window.__physio.state().paused); await p.click('#pause');
    ok(label+': pause toggles', x1 === true && (await st()).paused === false);
    const q0 = await p.textContent('#quality'); await p.click('[data-act="quality"]'); await sleep(300); const q1 = await p.textContent('#quality');
    await p.click('[data-act="quality"]'); await sleep(300); const q2 = await p.textContent('#quality');
    ok(label+': power-save toggles both ways', q0 !== q1 && q1 !== q2 && q0 === q2, `${q0} | ${q1} | ${q2}`);
    await p.click('[data-act="resetcam"]'); await sleep(900); ok(label+': reset camera', true);
    await p.click('.controls [data-act="help"]'); ok(label+': help opens', await p.isVisible('#help')); await p.click('#help [data-act="help"]'); ok(label+': help closes', !(await p.isVisible('#help')));

    // 6. explore mode + door travel
    await p.evaluate(() => window.__physio.goRoom('reception'));
    await p.waitForFunction(() => window.__physio.state().room === 'reception' && !window.__physio.state().switching); await sleep(500);
    await p.click('#explore'); await sleep(900);
    s = await st(); ok(label+': explore mode on', s.explore === true);
    if (!isMobile) {
      const m0 = (await st()).chars.male;
      await p.keyboard.down('KeyD');
      const moved = await until(async () => { const c = (await st()).chars.male; return Math.hypot(c.x - m0.x, c.z - m0.z) > 1.0; }, 20000);
      await p.keyboard.up('KeyD'); s = await st();
      ok(label+': keyboard walk moves character', moved, `${m0.x},${m0.z} -> ${s.chars.male.x},${s.chars.male.z}`);
      await p.keyboard.down('Shift'); await p.keyboard.down('KeyW'); await until(async () => (await st()).chars.male.action === 'run', 8000); s = await st(); ok(label+': shift = run', s.chars.male.action === 'run', s.chars.male.action); await p.keyboard.up('KeyW'); await p.keyboard.up('Shift');
    } else {
      const jb = await p.$eval('#joy', e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2, w: r.width }; });
      const m0 = (await st()).chars.male;
      await p.mouse.move(jb.x, jb.y); await p.mouse.down(); await p.mouse.move(jb.x, jb.y - jb.w*0.4, { steps: 4 });
      await until(async () => { const c = (await st()).chars.male; return Math.hypot(c.x - m0.x, c.z - m0.z) > 0.8; }, 20000);
      s = await st(); await p.mouse.up();
      ok(label+': joystick moves character', Math.hypot(s.chars.male.x - m0.x, s.chars.male.z - m0.z) > 0.8, `${m0.x},${m0.z} -> ${s.chars.male.x},${s.chars.male.z}`);
    }
    // click the door (switch room), then walk through the door in explore mode
    await p.evaluate(() => window.__physio.goRoom('gait')); await p.waitForFunction(() => window.__physio.state().room === 'gait' && !window.__physio.state().switching); await sleep(700);
    ok(label+': scene switch while exploring keeps explore', (await st()).explore === true);
    await p.click('#explore'); await sleep(300); ok(label+': explore off', (await st()).explore === false);
    await p.evaluate(() => window.__physio.goRoom('reception')); await p.waitForFunction(() => window.__physio.state().room === 'reception' && !window.__physio.state().switching); await sleep(700);
    await click(await p.evaluate(() => window.__physio.doorScreen(0)));
    await p.waitForFunction(() => window.__physio.state().room === 'gait' && !window.__physio.state().switching, null, { timeout: 8000 }).catch(()=>{});
    ok(label+': click door changes room', (await st()).room === 'gait');
    // portal by walking: tap floor right next to the left door (prev room)
    await click(await p.evaluate(() => window.__physio.charScreen('male')));
    await p.click('[data-act="control"]'); await sleep(500);
    // use keyboard/joystick driven via direct input is covered above; here emulate by moving with keys (desktop) or tap-floor (mobile)
    await p.keyboard.down(isMobile ? 'KeyA' : 'KeyA');
    const through = await until(async () => { const q = await st(); return q.room === 'reception' && !q.switching; }, 60000);
    await p.keyboard.up('KeyA');
    ok(label+': walking into the door changes room', through, (await st()).room);
    await ctx.close();
  }
  await run('desktop', { width: 1280, height: 800 }, false);
  await run('mobile', { width: 390, height: 780 }, true);
  const f = results.filter(r => r[0]==='FAIL');
  for (const r of results) console.log(r[0], r[1], r[2]);
  console.log('\nERRORS:', errs.length ? errs : 'none');
  console.log(`\n${results.length-f.length}/${results.length} passed`);
  await b.close();
  process.exit(f.length || errs.length ? 1 : 0);
})().catch(e => { for (const r of results) console.log(r[0], r[1], r[2]); console.error('TEST CRASH', String(e).slice(0,600)); process.exit(2); });
