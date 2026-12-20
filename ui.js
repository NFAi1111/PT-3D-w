// Panel rendering (info card / character pose card). All buttons use data-act and are handled in main.js.
import { INFO, POSES, CHARS } from './data.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderEquipPanel(key) {
  const i = INFO[key];
  if (!i) return '';
  return `
    <div class="p-head"><span class="p-icon">${i.icon}</span><div><span class="tag">${esc(i.tag)}</span><h2>${esc(i.name)}</h2></div></div>
    <p>${esc(i.desc)}</p>
    <h3>ใช้ทำอะไร</h3>
    <ul>${i.uses.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>
    <div class="safety"><b>ข้อควรระวัง</b> ${esc(i.safety)}</div>
    <div class="p-actions"><button data-act="focus" class="primary">🔍 ดูใกล้ๆ</button></div>`;
}

export function renderCharPanel(ch, state) {
  const c = CHARS[ch.key];
  const poses = POSES.map((p) => `<button data-act="pose" data-pose="${p.id}" class="${ch.pose === p.id ? 'active' : ''}" aria-pressed="${ch.pose === p.id}"><span>${p.icon}</span>${esc(p.label)}</button>`).join('');
  return `
    <div class="p-head"><span class="p-icon">${c.badge}</span><div><span class="tag">ตัวละคร</span><h2>${esc(c.name)}</h2></div></div>
    <p>เลือกท่าทางด้านล่าง หรือแตะพื้นในห้องเพื่อให้เดินไปที่นั่น</p>
    <h3>ท่าทาง</h3>
    <div class="pose-grid">${poses}</div>
    <h3>การเคลื่อนที่</h3>
    <div class="seg">
      <button data-act="speed" data-run="0" class="${state.run ? '' : 'active'}" aria-pressed="${!state.run}">🚶 เดิน</button>
      <button data-act="speed" data-run="1" class="${state.run ? 'active' : ''}" aria-pressed="${state.run}">🏃 วิ่ง</button>
    </div>
    <div class="p-actions"><button data-act="control" class="primary">🧭 ควบคุมตัวนี้เดินสำรวจ</button></div>`;
}
