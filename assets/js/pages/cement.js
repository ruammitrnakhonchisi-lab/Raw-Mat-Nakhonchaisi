import { api } from '../api.js';
import { STATE as AUTH } from '../auth.js';
import { esc, fmtNum, showErr, toast, todayISO, openModal, closeModal, downloadCsv } from '../ui.js';

/* ---------- คำนวณยอดคงเหลือรายวันของไซโลหนึ่งใบ ----------
 * ยอดตั้งต้น = silo.opening_kg ณ opening_date; ทุกวันที่มีข้อมูล: คงเหลือ(คำนวณ) = ก่อนหน้า + รับ - ใช้
 * ถ้ามี "นับจริง" -> ขาดเกิน = นับจริง - คงเหลือ(คำนวณ) และ re-baseline ยอดยกไป = นับจริง
 * (ต่างจาก Excel ที่ยอดคลาดเคลื่อนสะสมจนสิ้นเดือนแล้วค่อยรีเซ็ต) */
function computeSilo(silo, rows) {
  let bal = Number(silo.opening_kg) || 0;
  const out = [];
  rows.filter((r) => r.silo_code === silo.code && r.txn_date >= silo.opening_date)
    .sort((a, b) => (a.txn_date < b.txn_date ? -1 : 1))
    .forEach((r) => {
      const opening = bal;
      const rec = Number(r.received_kg) || 0;
      const used = Number(r.used_kg) || 0;
      const calc = opening + rec - used;
      const counted = r.counted_kg === null || r.counted_kg === undefined ? null : Number(r.counted_kg);
      const variance = counted === null ? null : counted - calc;
      bal = counted === null ? calc : counted;
      out.push({ date: r.txn_date, opening, rec, used, calc, counted, variance, close: bal, note: r.note || '' });
    });
  return { silo, days: out, level: bal, lastDate: out.length ? out[out.length - 1].date : silo.opening_date };
}

function avgDailyUse(days, n) {
  const used = days.filter((d) => d.used > 0).slice(-n);
  return used.length ? used.reduce((s, d) => s + d.used, 0) / used.length : 0;
}

/* ---------- ไซโล 3D (SVG: ทรงกระบอก + หลังคาโดม + กรวยล่าง + ขา) ---------- */
function siloSvg(code, label, pct, tone) {
  const p = Math.max(0, Math.min(1, pct));
  const x = 40, w = 120, rx = w / 2, ry = 14;
  const top = 50, bodyH = 190, bot = top + bodyH;     // ตัวถัง
  const level = bot - bodyH * p;                       // ผิวปูน
  const fill = tone === 'danger' ? ['#f0a39d', '#d93025', '#a8231a'] : tone === 'warn' ? ['#f6d98a', '#e8a91a', '#b8820f'] : ['#9fd0f7', '#1a73e8', '#0f5bc0'];
  const id = 'sg' + code;
  return '<svg viewBox="0 0 200 330" class="silo3d" role="img" aria-label="ไซโล ' + esc(code) + ' ' + Math.round(p * 100) + '%">' +
    '<defs>' +
    '<linearGradient id="' + id + 'b" x1="0" x2="1"><stop offset="0" stop-color="#9aa3b5"/><stop offset=".35" stop-color="#eef1f6"/><stop offset=".7" stop-color="#c3c9d6"/><stop offset="1" stop-color="#7d8699"/></linearGradient>' +
    '<linearGradient id="' + id + 'f" x1="0" x2="1"><stop offset="0" stop-color="' + fill[2] + '"/><stop offset=".4" stop-color="' + fill[0] + '"/><stop offset=".75" stop-color="' + fill[1] + '"/><stop offset="1" stop-color="' + fill[2] + '"/></linearGradient>' +
    '<linearGradient id="' + id + 'c" x1="0" x2="1"><stop offset="0" stop-color="#6e7789"/><stop offset=".4" stop-color="#b7beca"/><stop offset="1" stop-color="#5d6577"/></linearGradient>' +
    '<clipPath id="' + id + 'k"><path d="M' + x + ' ' + top + 'V' + bot + 'A' + rx + ' ' + ry + ' 0 0 0 ' + (x + w) + ' ' + bot + 'V' + top + 'Z"/></clipPath>' +
    '</defs>' +
    // เงาพื้น
    '<ellipse cx="100" cy="318" rx="70" ry="9" fill="rgba(0,0,0,.15)"/>' +
    // ขา
    '<rect x="52" y="262" width="7" height="52" fill="#5d6577"/><rect x="141" y="262" width="7" height="52" fill="#5d6577"/><rect x="94" y="268" width="12" height="46" fill="#6e7789"/>' +
    // กรวยล่าง
    '<path d="M' + x + ' ' + bot + 'A' + rx + ' ' + ry + ' 0 0 0 ' + (x + w) + ' ' + bot + 'L112 276L88 276Z" fill="url(#' + id + 'c)"/>' +
    '<rect x="86" y="274" width="28" height="8" rx="2" fill="#444c5c"/>' +
    // ตัวถัง
    '<path d="M' + x + ' ' + top + 'V' + bot + 'A' + rx + ' ' + ry + ' 0 0 0 ' + (x + w) + ' ' + bot + 'V' + top + 'Z" fill="url(#' + id + 'b)"/>' +
    // ปูนข้างใน (มองทะลุตามระดับ)
    '<g clip-path="url(#' + id + 'k)" opacity=".92">' + (p > 0 ? '<rect x="' + x + '" y="' + level + '" width="' + w + '" height="' + (bot + ry - level) + '" fill="url(#' + id + 'f)"/>' : '') +
    (p > 0 ? '<ellipse cx="100" cy="' + level + '" rx="' + rx + '" ry="' + ry + '" fill="' + fill[0] + '"/>' : '') + '</g>' +
    // เส้นสเกล 25/50/75
    [0.25, 0.5, 0.75].map((t) => {
      const y = bot - bodyH * t;
      return '<line x1="' + (x + w - 12) + '" x2="' + (x + w) + '" y1="' + y + '" y2="' + y + '" stroke="#3a4152" stroke-width="1.5"/>' +
        '<text x="' + (x + w + 4) + '" y="' + (y + 4) + '" font-size="10" fill="#6b7385">' + Math.round(t * 100) + '</text>';
    }).join('') +
    // หลังคา
    '<ellipse cx="100" cy="' + top + '" rx="' + rx + '" ry="' + ry + '" fill="#dfe3ec" stroke="#aab1c0"/>' +
    '<path d="M' + x + ' ' + top + 'A' + rx + ' 30 0 0 1 ' + (x + w) + ' ' + top + 'A' + rx + ' ' + ry + ' 0 0 0 ' + x + ' ' + top + 'Z" fill="url(#' + id + 'b)" stroke="#aab1c0"/>' +
    '<rect x="94" y="14" width="12" height="14" fill="#5d6577"/><ellipse cx="100" cy="14" rx="6" ry="2.5" fill="#8a93a5"/>' +
    '<text x="100" y="' + (top + 100) + '" text-anchor="middle" font-size="26" font-weight="800" fill="#1f2430" style="paint-order:stroke;stroke:#fff;stroke-width:3px">' + esc(label) + '</text>' +
    '</svg>';
}

function toneOf(silo, level) {
  if (level <= Number(silo.low_kg)) return 'danger';
  if (level >= Number(silo.high_kg)) return 'warn';
  return 'ok';
}

function siloCard(c) {
  const cap = Number(c.silo.capacity_kg) || 1;
  const pct = c.level / cap;
  const tone = toneOf(c.silo, c.level);
  const avg = avgDailyUse(c.days, 14);
  const daysLeft = avg > 0 ? c.level / avg : null;
  const last = c.days.filter((d) => d.variance !== null).slice(-1)[0];
  const badge = tone === 'danger' ? '<span class="badge badge-danger">ต่ำกว่าจุดเตือน</span>'
    : tone === 'warn' ? '<span class="badge badge-warn">ใกล้เต็ม</span>' : '<span class="badge badge-success">ปกติ</span>';
  const unset = !c.days.length && !Number(c.silo.opening_kg);
  return '<div class="card silo-card">' + siloSvg(c.silo.code, 'S' + c.silo.seq, pct, tone) +
    '<div class="silo-info"><div class="silo-title">' + esc(c.silo.name || c.silo.code) + ' ' + badge + '</div>' +
    '<div class="silo-qty">' + fmtNum(c.level) + ' <small>กก.</small></div>' +
    (unset ? '<div class="alert alert-error" style="margin:6px 0">ยังไม่ได้ตั้งยอดตั้งต้น — แอดมินกด ⚙️ ตั้งค่าไซโล</div>' : '') +
    '<div class="muted small">' + Math.round(pct * 100) + '% ของความจุ ' + fmtNum(cap) + ' กก. (≈ ' + fmtNum(c.level / 1000) + ' ตัน)</div>' +
    '<div class="silo-stats">' +
    '<div><span class="lbl">ใช้เฉลี่ย/วัน (14 วัน)</span><span class="val">' + fmtNum(avg) + '</span></div>' +
    '<div><span class="lbl">พอใช้อีก</span><span class="val">' + (daysLeft === null ? '-' : fmtNum(daysLeft) + ' วัน') + '</span></div>' +
    '<div><span class="lbl">จุดเตือนต่ำ</span><span class="val">' + fmtNum(c.silo.low_kg) + '</span></div>' +
    '<div><span class="lbl">นับจริงล่าสุด</span><span class="val">' + (last ? esc(last.date) + '<br>' + varianceHtml(last.variance) : '-') + '</span></div>' +
    '</div></div></div>';
}

function varianceHtml(v) {
  if (v === null || v === undefined) return '<span class="muted">-</span>';
  const pct = v === 0 ? 0 : v;
  const cls = Math.abs(pct) >= 3000 ? 'text-danger' : Math.abs(pct) >= 1000 ? 'text-warn' : '';
  return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + fmtNum(v) + '</span>';
}

/* ---------- กราฟคงเหลือย้อนหลัง (รวมต่อแพลนต์: ข้อมูลเก่าระดับแพลนต์ + ไซโลใหม่รวมกัน) ---------- */
function plantSeries(calcs, plant) {
  const mine = calcs.filter((c) => c.silo.plant === plant);
  const dates = Array.from(new Set([].concat(...mine.map((c) => c.days.map((d) => d.date))))).sort();
  const idx = mine.map(() => 0);
  const cur = mine.map(() => 0);
  return dates.map((date) => {
    mine.forEach((c, i) => {
      while (idx[i] < c.days.length && c.days[idx[i]].date <= date) { cur[i] = c.days[idx[i]].close; idx[i]++; }
    });
    return { date, close: cur.reduce((a, b) => a + b, 0) };
  });
}

function trendSvg(calcs) {
  const N = 45;
  const plants = Array.from(new Set(calcs.filter((c) => c.silo.active).map((c) => c.silo.plant)));
  const series = plants.map((p) => plantSeries(calcs, p).slice(-N));
  const lows = plants.map((p) => calcs.filter((c) => c.silo.plant === p && c.silo.active).reduce((a, c) => a + Number(c.silo.low_kg), 0));
  const W = 640, H = 160, padL = 44, padB = 20, padT = 8;
  const maxV = Math.max(1, ...plants.map((p) => calcs.filter((c) => c.silo.plant === p && c.silo.active).reduce((a, c) => a + Number(c.silo.capacity_kg), 0)));
  const colors = ['#1a73e8', '#e8750a'];
  const len = Math.max(...series.map((s) => s.length), 1);
  const X = (i) => padL + (len <= 1 ? 0 : (i / (len - 1)) * (W - padL - 10));
  const Y = (v) => padT + (1 - v / maxV) * (H - padT - padB);
  let g = [0, 0.5, 1].map((t) => '<line x1="' + padL + '" x2="' + (W - 10) + '" y1="' + Y(maxV * t) + '" y2="' + Y(maxV * t) + '" stroke="#e3e7ee"/>' +
    '<text x="' + (padL - 4) + '" y="' + (Y(maxV * t) + 3) + '" text-anchor="end" font-size="10" fill="#6b7385">' + fmtNum(maxV * t / 1000) + 't</text>').join('');
  plants.forEach((p, k) => {
    const sr = series[k];
    if (!sr.length) return;
    g += '<polyline fill="none" stroke="' + colors[k % 2] + '" stroke-width="2" points="' + sr.map((d, i) => X(i + (len - sr.length)).toFixed(1) + ',' + Y(d.close).toFixed(1)).join(' ') + '"/>';
    g += '<line x1="' + padL + '" x2="' + (W - 10) + '" y1="' + Y(lows[k]) + '" y2="' + Y(lows[k]) + '" stroke="' + colors[k % 2] + '" stroke-dasharray="4 4" opacity=".4"/>';
  });
  const first = series.find((s) => s.length);
  if (first) g += '<text x="' + padL + '" y="' + (H - 4) + '" font-size="10" fill="#6b7385">' + esc(first[0].date) + '</text>' +
    '<text x="' + (W - 10) + '" y="' + (H - 4) + '" text-anchor="end" font-size="10" fill="#6b7385">' + esc(first[first.length - 1].date) + '</text>';
  const legend = plants.map((p, k) => '<span><i style="background:' + colors[k % 2] + '"></i>แพลนต์ ' + esc(p) + ' (รวม 2 ไซโล)</span>').join('');
  return '<div class="legend">' + legend + '<span class="muted">เส้นประ = จุดเตือนต่ำรวม</span></div><svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto">' + g + '</svg>';
}

function plantSection(list, plant) {
  const total = list.reduce((a, c) => a + c.level, 0);
  const cap = list.reduce((a, c) => a + Number(c.silo.capacity_kg), 0) || 1;
  return '<div class="section-title" style="margin-top:8px"><h3>🏭 แพลนต์ ' + esc(plant) + ' — รวม ' + fmtNum(total) + ' กก. (' + Math.round(total / cap * 100) + '% ของ ' + fmtNum(cap / 1000) + ' ตัน)</h3></div>' +
    '<div class="silo-grid">' + list.map(siloCard).join('') + '</div>';
}

/* ---------- หน้า ---------- */
export async function renderCement(content) {
  try {
    const [silos, daily] = await Promise.all([api.getCementSilos(), api.getCementDaily()]);
    if (!silos.length) {
      content.innerHTML = '<div class="alert alert-error">ยังไม่มีข้อมูลไซโล — รัน supabase/add_cement_silos.sql ก่อน</div>';
      return;
    }
    const isAdmin = AUTH.profile.role === 'admin';
    const calcs = silos.map((s) => computeSilo(s, daily));
    const act = calcs.filter((c) => c.silo.active);
    const plants = Array.from(new Set(act.map((c) => c.silo.plant)));
    const months = Array.from(new Set(daily.map((r) => r.txn_date.slice(0, 7)))).sort().reverse();
    let month = months[0] || todayISO().slice(0, 7);

    content.innerHTML =
      plants.map((p) => plantSection(act.filter((c) => c.silo.plant === p), p)).join('') +
      '<div class="card" style="margin-top:16px"><div class="section-title"><h3>📈 ระดับปูนรวมแต่ละแพลนต์ ย้อนหลัง 45 วัน</h3></div>' + trendSvg(calcs) + '</div>' +
      '<div class="card" style="margin-top:16px"><div class="section-title"><h3>✍️ บันทึกประจำวัน</h3></div><div id="cmForm"></div></div>' +
      '<details class="card" id="cmBackfillBox" style="margin-top:16px"' + (bf.open ? ' open' : '') + '><summary>🗓️ กรอกย้อนหลังหลายวัน</summary><div id="cmBackfill"></div></details>' +
      '<div class="section-title" style="margin-top:20px"><h3>📅 ตารางประจำเดือน</h3>' +
      '<div class="toolbar"><select id="cmMonth">' + (months.length ? months : [month]).map((m) => '<option value="' + m + '">' + m + '</option>').join('') + '</select>' +
      '<button class="btn btn-ghost" id="cmCsv">⬇️ CSV</button>' +
      (isAdmin ? '<button class="btn btn-ghost" id="cmSettings">⚙️ ตั้งค่าไซโล</button>' : '') + '</div></div>' +
      '<div id="cmTable"></div>';

    renderForm(act, daily);
    renderBackfill(act, daily, () => renderCement(content));
    document.getElementById('cmBackfillBox').addEventListener('toggle', (e) => { bf.open = e.target.open; });
    const draw = () => { document.getElementById('cmTable').innerHTML = monthTable(calcs, month); };
    draw();
    document.getElementById('cmMonth').addEventListener('change', (e) => { month = e.target.value; draw(); });
    document.getElementById('cmCsv').addEventListener('click', () => downloadCsv(monthCsv(calcs, month), 'cement-' + month + '.csv'));
    if (isAdmin) document.getElementById('cmSettings').addEventListener('click', () => settingsModal(silos.filter((x) => x.active), () => renderCement(content)));
  } catch (err) {
    showErr(content)(err);
  }
}

function renderForm(calcs, daily) {
  const el = document.getElementById('cmForm');
  const byKey = {};
  daily.forEach((r) => { byKey[r.txn_date + '|' + r.silo_code] = r; });
  const rowHtml = (c) => {
    const k = c.silo.code;
    return '<div class="cm-row"><div class="cm-code">' + esc(c.silo.name || k) + '</div>' +
      '<div class="form-field"><label>รับเข้า (กก.)</label><input type="number" min="0" step="1" id="cm_rec_' + k + '"></div>' +
      '<div class="form-field"><label>ใช้ไป (กก.)</label><input type="number" min="0" step="1" id="cm_use_' + k + '"></div>' +
      '<div class="form-field"><label>นับจริง (กก.) <span class="muted">ถ้ามี</span></label><input type="number" min="0" step="1" id="cm_cnt_' + k + '"></div>' +
      '<div class="form-field"><label>หมายเหตุ</label><input type="text" id="cm_note_' + k + '"></div></div>';
  };
  el.innerHTML = '<div class="form-field" style="max-width:220px"><label>วันที่</label><input type="date" id="cm_date" max="' + todayISO() + '" value="' + todayISO() + '"></div>' +
    calcs.map(rowHtml).join('') +
    '<div class="text-warn small" id="cm_early"></div>' +
    '<div class="muted small" style="margin:6px 0 10px">วันที่มีข้อมูลอยู่แล้วจะถูกโหลดมาให้แก้ไข • ถ้ากรอก "นับจริง" ระบบจะคำนวณส่วนต่าง และใช้ยอดนับเป็นยอดยกไปวันถัดไป</div>' +
    '<button class="btn btn-primary" id="cmSave">บันทึก</button>';
  const load = () => {
    const d = document.getElementById('cm_date').value;
    calcs.forEach((c) => {
      const r = byKey[d + '|' + c.silo.code] || {};
      const set = (id, v) => { document.getElementById(id + c.silo.code).value = v === null || v === undefined || v === 0 ? '' : v; };
      set('cm_rec_', r.received_kg); set('cm_use_', r.used_kg); set('cm_cnt_', r.counted_kg);
      document.getElementById('cm_note_' + c.silo.code).value = r.note || '';
      // ก่อนวันที่ยอดตั้งต้น ระบบไม่นำมาคิดยอด จึงปิดช่องไว้
      ['cm_rec_', 'cm_use_', 'cm_cnt_', 'cm_note_'].forEach((id) => { document.getElementById(id + c.silo.code).disabled = d < c.silo.opening_date; });
    });
    const early = calcs.filter((c) => d < c.silo.opening_date);
    document.getElementById('cm_early').textContent = early.length ? earlyText(early) : '';
  };
  load();
  document.getElementById('cm_date').addEventListener('change', load);
  document.getElementById('cmSave').addEventListener('click', async () => {
    const d = document.getElementById('cm_date').value;
    if (!d) { toast('เลือกวันที่ก่อน', 'error'); return; }
    const btn = document.getElementById('cmSave');
    btn.disabled = true;
    try {
      let n = 0;
      for (const c of calcs) {
        if (d < c.silo.opening_date) continue;
        const k = c.silo.code;
        const g = (id) => document.getElementById(id + k).value;
        const rec = Number(g('cm_rec_')) || 0, use = Number(g('cm_use_')) || 0;
        const cnt = g('cm_cnt_') === '' ? null : Number(g('cm_cnt_'));
        const had = byKey[d + '|' + k];
        if (!rec && !use && cnt === null && !g('cm_note_') && !had) continue;
        if (rec < 0 || use < 0 || (cnt !== null && cnt < 0)) throw new Error('ห้ามกรอกค่าติดลบ');
        await api.saveCementDay({ p_txn_date: d, p_silo_code: k, p_received_kg: rec, p_used_kg: use, p_counted_kg: cnt, p_note: g('cm_note_') });
        n++;
      }
      if (!n) { toast('ไม่มีข้อมูลให้บันทึก', 'error'); btn.disabled = false; return; }
      toast('บันทึกแล้ว', 'success');
      renderCement(document.getElementById('content'));
    } catch (err) {
      toast(err.message || String(err), 'error');
      btn.disabled = false;
    }
  });
}

/* ---------- กรอกย้อนหลังหลายวัน (ตารางแบบ Excel) ---------- */
const bf = { open: false, plant: '', from: '', to: '' };
const BF_MAX_DAYS = 62;
const BF_KEYS = [['rec', 'received_kg', 'รับ'], ['use', 'used_kg', 'ใช้'], ['cnt', 'counted_kg', 'นับจริง']];

function earlyText(list) {
  return list.map((c) => (c.silo.name || c.silo.code) + ' เริ่มคิดยอดตั้งแต่ ' + c.silo.opening_date).join(', ') +
    ' — ถ้าจะลงข้อมูลก่อนหน้านั้น ให้แอดมินเลื่อน "วันที่ยอดตั้งต้น" ใน ⚙️ ตั้งค่าไซโล (พร้อมยอดคงเหลือ ณ ต้นวันนั้น)';
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function renderBackfill(calcs, daily, done) {
  const el = document.getElementById('cmBackfill');
  const today = todayISO();
  const plants = Array.from(new Set(calcs.map((c) => c.silo.plant)));
  if (!plants.includes(bf.plant)) bf.plant = plants[0];
  if (!bf.to) bf.to = today;
  if (!bf.from) bf.from = addDays(bf.to, -13);
  const byKey = {};
  daily.forEach((r) => { byKey[r.txn_date + '|' + r.silo_code] = r; });
  const edits = {};  // 'date|silo' -> { rec, use, cnt } (string) เฉพาะที่ต่างจากในระบบ
  const orig = (key, field) => {
    const v = (byKey[key] || {})[field];
    return v === null || v === undefined || (Number(v) === 0 && field !== 'counted_kg') ? '' : String(v);
  };
  const dirty = (key, k) => !!edits[key] && edits[key][k] !== orig(key, BF_KEYS.find((x) => x[0] === k)[1]);

  el.innerHTML = '<div class="toolbar"><select id="bfPlant">' + plants.map((p) => '<option value="' + esc(p) + '"' + (p === bf.plant ? ' selected' : '') + '>แพลนต์ ' + esc(p) + '</option>').join('') + '</select>' +
    '<label class="small">ตั้งแต่ <input type="date" id="bfFrom" max="' + today + '" value="' + bf.from + '"></label>' +
    '<label class="small">ถึง <input type="date" id="bfTo" max="' + today + '" value="' + bf.to + '"></label></div>' +
    '<div class="muted small" style="margin:8px 0">กรอกได้หลายวันแล้วบันทึกครั้งเดียว • คัดลอกหลายช่องจาก Excel มาวางได้ • กด Enter เพื่อลงแถวถัดไป • หน่วย กก.</div>' +
    '<div class="text-warn small" id="bfWarn"></div><div id="bfGrid"></div>' +
    '<button class="btn btn-primary" id="bfSave" style="margin-top:10px">บันทึกทั้งหมด</button>';

  const gridEl = document.getElementById('bfGrid');
  const list = () => calcs.filter((c) => c.silo.plant === bf.plant);

  // คงเหลือสด: รวมค่าที่ยังไม่บันทึกเข้ากับข้อมูลเดิมแล้วคำนวณใหม่
  const refresh = () => {
    list().forEach((c) => {
      const merged = {};
      daily.filter((r) => r.silo_code === c.silo.code).forEach((r) => { merged[r.txn_date] = r; });
      Object.keys(edits).forEach((key) => {
        const [date, code] = key.split('|');
        const e = edits[key];
        if (code === c.silo.code) merged[date] = { txn_date: date, silo_code: code, received_kg: e.rec, used_kg: e.use, counted_kg: e.cnt === '' ? null : e.cnt };
      });
      const days = computeSilo(c.silo, Object.values(merged)).days;
      let i = 0, bal = Number(c.silo.opening_kg) || 0;
      gridEl.querySelectorAll('[data-bal="' + c.silo.code + '"]').forEach((td) => {
        const date = td.dataset.date;
        while (i < days.length && days[i].date <= date) bal = days[i++].close;
        const early = date < c.silo.opening_date;
        td.textContent = early ? '-' : fmtNum(bal);
        td.classList.toggle('text-danger', !early && (bal < 0 || bal > Number(c.silo.capacity_kg)));
      });
    });
    const n = Object.keys(edits).length;
    document.getElementById('bfSave').textContent = n ? 'บันทึกทั้งหมด (' + n + ' รายการ)' : 'บันทึกทั้งหมด';
  };

  const setCell = (input, text) => {
    const v = text.replace(/[,\s]/g, '');
    input.value = v === '-' ? '' : v;
    const key = input.dataset.date + '|' + input.dataset.silo;
    const e = edits[key] || {};
    if (!edits[key]) BF_KEYS.forEach(([k, field]) => { e[k] = orig(key, field); });
    e[input.dataset.k] = input.value;
    if (BF_KEYS.every(([k, field]) => e[k] === orig(key, field))) delete edits[key];
    else edits[key] = e;
    input.classList.toggle('bf-dirty', dirty(key, input.dataset.k));
  };

  const draw = () => {
    const warn = document.getElementById('bfWarn');
    const dates = [];
    for (let d = bf.from; d && d <= bf.to && d <= today && dates.length <= BF_MAX_DAYS; d = addDays(d, 1)) dates.push(d);
    if (!dates.length || dates.length > BF_MAX_DAYS) {
      warn.textContent = '';
      gridEl.innerHTML = '<div class="empty-state">เลือกช่วงวันที่ให้ถูกต้อง (ไม่เกิน ' + BF_MAX_DAYS + ' วัน)</div>';
      return;
    }
    const cols = list();
    const early = cols.filter((c) => bf.from < c.silo.opening_date);
    warn.textContent = early.length ? earlyText(early) : '';
    const head = '<tr><th rowspan="2">วันที่</th>' + cols.map((c) => '<th colspan="4">' + esc(c.silo.name || c.silo.code) + '</th>').join('') + '</tr><tr>' +
      cols.map(() => BF_KEYS.map((x) => '<th>' + x[2] + '</th>').join('') + '<th>คงเหลือ</th>').join('') + '</tr>';
    const body = dates.map((date) => '<tr><td>' + date + '</td>' + cols.map((c) => {
      const key = date + '|' + c.silo.code;
      return BF_KEYS.map(([k, field, label]) => '<td><input type="text" inputmode="decimal" aria-label="' + esc(c.silo.code + ' ' + label + ' ' + date) + '" data-date="' + date + '" data-silo="' + esc(c.silo.code) + '" data-k="' + k + '"' +
        ' class="' + (dirty(key, k) ? 'bf-dirty' : '') + '" value="' + esc(edits[key] ? edits[key][k] : orig(key, field)) + '"' + (date < c.silo.opening_date ? ' disabled' : '') + '></td>').join('') +
        '<td data-bal="' + esc(c.silo.code) + '" data-date="' + date + '"></td>';
    }).join('') + '</tr>').join('');
    gridEl.innerHTML = '<div class="table-wrap bf-wrap"><table class="cm-table bf-table"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>';
    refresh();
  };

  gridEl.addEventListener('input', (e) => { setCell(e.target, e.target.value); refresh(); });
  gridEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const tr = e.target.closest('tr').nextElementSibling;
    const next = tr && tr.querySelector('input[data-silo="' + e.target.dataset.silo + '"][data-k="' + e.target.dataset.k + '"]');
    if (next) next.focus();
  });
  gridEl.addEventListener('paste', (e) => {
    const text = e.clipboardData.getData('text').replace(/\r/g, '').replace(/\n$/, '');
    if (!/[\t\n]/.test(text)) return;
    e.preventDefault();
    const rows = Array.from(gridEl.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('input')));
    const r0 = rows.findIndex((r) => r.includes(e.target));
    if (r0 < 0) return;
    const c0 = rows[r0].indexOf(e.target);
    text.split('\n').forEach((line, i) => {
      line.split('\t').forEach((cell, j) => {
        const input = rows[r0 + i] && rows[r0 + i][c0 + j];
        if (input && !input.disabled) setCell(input, cell);
      });
    });
    refresh();
  });
  document.getElementById('bfPlant').addEventListener('change', (e) => { bf.plant = e.target.value; draw(); });
  document.getElementById('bfFrom').addEventListener('change', (e) => { bf.from = e.target.value; draw(); });
  document.getElementById('bfTo').addEventListener('change', (e) => { bf.to = e.target.value; draw(); });
  document.getElementById('bfSave').addEventListener('click', async () => {
    const keys = Object.keys(edits).sort();
    if (!keys.length) { toast('ยังไม่มีข้อมูลที่แก้ไข', 'error'); return; }
    // ตรวจทุกรายการก่อน จะได้ไม่บันทึกค้างครึ่งเดียว
    const bad = keys.find((key) => BF_KEYS.some(([k]) => { const v = edits[key][k]; return v !== '' && !(Number(v) >= 0); }));
    if (bad) { toast('ค่าไม่ถูกต้อง (ต้องเป็นตัวเลขไม่ติดลบ): ' + bad.replace('|', ' '), 'error'); return; }
    const btn = document.getElementById('bfSave');
    btn.disabled = true;
    let saved = 0;
    try {
      for (const key of keys) {
        const [date, code] = key.split('|');
        const e = edits[key];
        const row = { received_kg: Number(e.rec) || 0, used_kg: Number(e.use) || 0, counted_kg: e.cnt === '' ? null : Number(e.cnt) };
        await api.saveCementDay({ p_txn_date: date, p_silo_code: code, p_received_kg: row.received_kg, p_used_kg: row.used_kg,
          p_counted_kg: row.counted_kg, p_note: (byKey[key] || {}).note || '' });
        delete edits[key];
        saved++;
      }
      toast('บันทึกแล้ว ' + saved + ' รายการ', 'success');
      done();
    } catch (err) {
      toast('บันทึกได้ ' + saved + '/' + keys.length + ' รายการ: ' + (err.message || String(err)), 'error');
      btn.disabled = false;
      refresh();
    }
  });
  draw();
}

function monthCols(calcs, month) {
  return calcs.filter((c) => c.days.some((d) => d.date.slice(0, 7) === month) || (c.silo.active && c.silo.opening_date.slice(0, 7) <= month));
}

function monthRows(calcs, month) {
  calcs = monthCols(calcs, month);
  const dates = new Set();
  calcs.forEach((c) => c.days.forEach((d) => { if (d.date.slice(0, 7) === month) dates.add(d.date); }));
  return Array.from(dates).sort().map((date) => ({
    date, by: calcs.map((c) => c.days.find((d) => d.date === date) || null),
  }));
}

function monthTable(all, month) {
  const calcs = monthCols(all, month);
  const rows = monthRows(all, month);
  if (!rows.length) return '<div class="empty-state">ไม่มีข้อมูลเดือนนี้</div>';
  const head = '<tr><th rowspan="2">วันที่</th>' + calcs.map((c) => '<th colspan="5" style="text-align:center">' + esc(c.silo.plant === c.silo.code ? c.silo.code + ' รวม' : c.silo.plant + ' S' + c.silo.seq) + '</th>').join('') + '</tr><tr>' +
    calcs.map(() => '<th>รับ</th><th>ใช้</th><th>คงเหลือ</th><th>นับจริง</th><th>ขาด/เกิน</th>').join('') + '</tr>';
  const sum = calcs.map(() => ({ rec: 0, used: 0, var: 0 }));
  const body = rows.map((r) => '<tr><td>' + esc(r.date) + '</td>' + r.by.map((d, i) => {
    if (!d) return '<td colspan="5" class="muted">-</td>';
    sum[i].rec += d.rec; sum[i].used += d.used; sum[i].var += d.variance || 0;
    return '<td>' + (d.rec ? fmtNum(d.rec) : '') + '</td><td>' + (d.used ? fmtNum(d.used) : '') + '</td><td><b>' + fmtNum(d.close) + '</b></td>' +
      '<td>' + (d.counted === null ? '' : fmtNum(d.counted)) + '</td><td>' + varianceHtml(d.variance) + '</td>';
  }).join('') + '</tr>').join('');
  const foot = '<tr><th>รวม</th>' + sum.map((s) => '<th>' + fmtNum(s.rec) + '</th><th>' + fmtNum(s.used) + '</th><th></th><th></th><th>' + (s.var > 0 ? '+' : '') + fmtNum(s.var) + '</th>').join('') + '</tr>';
  return '<div class="table-wrap"><table class="cm-table"><thead>' + head + '</thead><tbody>' + body + '</tbody><tfoot>' + foot + '</tfoot></table></div>';
}

function monthCsv(all, month) {
  const calcs = monthCols(all, month);
  return monthRows(all, month).map((r) => {
    const o = { วันที่: r.date };
    calcs.forEach((c, i) => {
      const d = r.by[i], k = c.silo.code;
      o[k + ' รับ'] = d ? d.rec : ''; o[k + ' ใช้'] = d ? d.used : ''; o[k + ' คงเหลือ'] = d ? d.close : '';
      o[k + ' นับจริง'] = d && d.counted !== null ? d.counted : ''; o[k + ' ขาดเกิน'] = d && d.variance !== null ? d.variance : '';
    });
    return o;
  });
}

function settingsModal(silos, done) {
  const f = (s, key, label, type) => '<div class="form-field"><label>' + label + '</label><input type="' + (type || 'number') + '" id="cs_' + key + '_' + s.code + '" value="' + esc(s[key]) + '"></div>';
  const body = silos.map((s) => '<h4>' + esc(s.code) + '</h4>' + f(s, 'name', 'ชื่อ', 'text') + f(s, 'capacity_kg', 'ความจุ (กก.)') + f(s, 'low_kg', 'จุดเตือนต่ำ (กก.)') +
    f(s, 'high_kg', 'จุดเตือนใกล้เต็ม (กก.)') + f(s, 'opening_date', 'วันที่ยอดตั้งต้น', 'date') + f(s, 'opening_kg', 'ยอดตั้งต้น (กก.)')).join('') +
    '<p class="muted small">ความจุ/จุดเตือนเป็นค่าประมาณตั้งต้น ปรับให้ตรงกับไซโลจริง • เปลี่ยนยอดตั้งต้นจะคำนวณยอดทุกวันใหม่</p><button class="btn btn-primary" id="csSave">บันทึก</button>';
  openModal('ตั้งค่าไซโล', body, () => {
    document.getElementById('csSave').addEventListener('click', async () => {
      try {
        for (const s of silos) {
          const g = (k) => document.getElementById('cs_' + k + '_' + s.code).value;
          const cap = Number(g('capacity_kg'));
          if (!(cap > 0)) throw new Error('ความจุต้องมากกว่า 0');
          await api.updateCementSilo(s.code, { name: g('name'), capacity_kg: cap, low_kg: Number(g('low_kg')), high_kg: Number(g('high_kg')), opening_date: g('opening_date'), opening_kg: Number(g('opening_kg')) });
        }
        closeModal(); toast('บันทึกแล้ว', 'success'); done();
      } catch (err) { toast(err.message || String(err), 'error'); }
    });
  });
}
