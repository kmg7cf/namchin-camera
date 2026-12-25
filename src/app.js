import { analyze, measureBody, pickShot, rankBurst, gammaFor, ASPECT, SHOTS } from './engine.js';
import * as V from './vision.js';
import { finish } from './finish.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), over = $('over'), ox = over.getContext('2d');
const work = Object.assign(document.createElement('canvas'), { width: 480, height: 640 });
const wx = work.getContext('2d', { willReadFrequently: true });
const S = { stream: null, track: null, facing: 'environment', zoom: 1, hwZoom: false, shot: 'auto', autoShot: 'full', autoSince: 0, auto: true, armed: true, classic: true, running: false, busy: false, still: false, mode: 'camera', pan: { x: .5, y: .5 }, tilt: null, face: null, light: null, last: null, readySince: 0, tip: null, tipAt: 0, score: 0, smooth: null };

/* ---------- 준비 ---------- */
let booting;
const boot = () => booting ||= (async () => {
  $('load').hidden = false;
  await V.init((r) => { $('bar').style.width = `${r * 100}%`; $('loadText').textContent = r < 1 ? `가이드 내려받는 중 ${Math.round(r * 100)}%` : '거의 다 됐어요'; });
  $('load').hidden = true;
})().catch((e) => { booting = null; $('load').hidden = true; throw e; });
const fail = (m) => { $('err').textContent = m; $('err').hidden = false; };

function onMotion(e) {
  const a = e.accelerationIncludingGravity; if (!a || a.y == null) return;
  const s = Math.sign(a.y) || 1, g = Math.hypot(a.x, a.y, a.z) || 1; // iOS와 안드로이드는 부호가 반대라 세로로 든 상태를 기준으로 맞춘다
  const roll = Math.atan2(a.x * s, Math.abs(a.y)) * 57.3, pitch = Math.asin(Math.max(-1, Math.min(1, a.z * s / g))) * 57.3;
  S.tilt = S.tilt ? { roll: S.tilt.roll * .8 + roll * .2, pitch: S.tilt.pitch * .8 + pitch * .2 } : { roll, pitch };
}

async function openCamera() {
  S.stream?.getTracks().forEach((t) => t.stop());
  setMode('camera');
  S.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: S.facing, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } } });
  S.track = S.stream.getVideoTracks()[0];
  const cap = S.track.getCapabilities?.() || {};
  S.hwZoom = !!(cap.zoom && cap.zoom.min <= 1 && cap.zoom.max >= 2);
  S.zoom = 1; $('zoom').textContent = '1x'; video.style.scale = 1;
  if (S.hwZoom) S.track.applyConstraints({ advanced: [{ zoom: 1 }] }).catch(() => {});
  video.srcObject = S.stream; await video.play();
  $('view').classList.toggle('mirror', S.facing === 'user');
}

$('start').onclick = async () => {
  $('err').hidden = true; $('start').disabled = true;
  // 아이폰은 누른 순간에만 동작 센서를 허락받을 수 있어 가장 먼저 묻는다
  const motion = self.DeviceMotionEvent?.requestPermission ? DeviceMotionEvent.requestPermission().catch(() => 'denied') : Promise.resolve('granted');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'NotAllowedError' });
    await openCamera();
    if (await motion === 'granted') { removeEventListener('devicemotion', onMotion); addEventListener('devicemotion', onMotion); }
    await boot();
    show('cam'); S.running = true; S.armed = true; loop();
  } catch (e) {
    stopCamera();
    console.warn(e);
    fail(e.name === 'NotAllowedError' ? '카메라를 쓸 수 없어요. 사파리에서 열었는지, 카메라를 허용했는지 확인해 주세요. 사진과 영상 올리기는 그대로 쓸 수 있어요.'
      : e.name === 'NotFoundError' ? '카메라를 찾지 못했어요. 폰에서 열어 주세요.' : '준비하다 멈췄어요. 인터넷 연결을 확인하고 다시 눌러 주세요.');
  } finally { $('start').disabled = false; }
};
function stopCamera() { S.running = false; S.stream?.getTracks().forEach((t) => t.stop()); S.stream = null; video.pause(); video.srcObject = null; if (video.src) { URL.revokeObjectURL(video.src); video.removeAttribute('src'); video.load(); } }
function show(id) { $('home').hidden = id !== 'home'; $('cam').hidden = id !== 'cam'; }
$('exit').onclick = () => { S.gen++; stopCamera(); show('home'); };
function setMode(m) {
  Object.assign(S, { mode: m, still: m === 'photo', pan: { x: .5, y: .5 }, tip: null, last: null, smooth: null, face: null, light: null, readySince: 0, score: 0, autoSince: 0 });
  $('cam').className = m; $('still').hidden = m !== 'photo'; video.hidden = m === 'photo'; $('more').hidden = m !== 'photo';
  $('next').hidden = m === 'camera'; $('next').textContent = m === 'photo' ? '다른 사진' : '잘 나온 순간 찾기';
  if (m !== 'camera') { S.facing = 'environment'; S.zoom = 1; S.hwZoom = false; video.style.scale = 1; $('view').classList.remove('mirror'); }
  video.style.objectPosition = $('still').style.objectPosition = '';
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.stream && S.track?.readyState === 'ended') openCamera().catch(() => $('exit').click()); });

/* ---------- 화면 자르기: 미리보기·분석·저장이 모두 같은 3:4 영역을 쓴다 ---------- */
function crop(src, w, h) {
  const z = src === video && !S.hwZoom ? S.zoom : 1;
  let cw = w, ch = w / ASPECT; if (ch > h) { ch = h; cw = h * ASPECT; }
  cw /= z; ch /= z;
  const put = (c, full, len) => Math.min(full - len, Math.max(0, c * full - len / 2));
  return [put(S.pan.x, w, cw), put(S.pan.y, h, ch), cw, ch];
}
/** 올린 사진·영상이 3:4가 아니면(가로 사진, 9:16 영상) 사람이 있는 쪽을 잘라 쓴다 */
function follow(src, w, h) {
  if (Math.abs(w / h - ASPECT) < .02) return;
  const k = Math.min(480 / w, 640 / h), dw = w * k, dh = h * k, x = (480 - dw) / 2, y = (640 - dh) / 2;
  wx.fillStyle = '#777'; wx.fillRect(0, 0, 480, 640); wx.drawImage(src, x, y, dw, dh);
  const p = V.readPose(work); if (!p) return;
  // 자르는 자리도 안내 규칙의 목표를 따른다: 전신은 발을 아래쪽에, 그 외에는 눈을 위쪽 3분의 1에. 정수리는 자르지 않는다
  const b = measureBody(p), full = pickShot(b) === 'full', py = (v) => (v * 640 - y) / dh, len = crop(src, w, h)[3] / h;
  const top = Math.min(full ? py(b.feet) - .93 * len : py(b.eye.y) - SHOTS.half.eyeY * len, py(b.headTop) - .03 * len);
  S.pan = { x: (b.x * 480 - x) / dw, y: top + len / 2 };
  const [cx, cy, cw, ch] = crop(src, w, h), pc = (o, f, l) => f - l < 1 ? '50%' : `${o / (f - l) * 100}%`;
  src.style.objectPosition = `${pc(cx, w, cw)} ${pc(cy, h, ch)}`;
}
function fovV() { // 아이폰 기본 렌즈(26mm 상당)의 긴 변 화각 약 65도에서 자른 만큼 줄인다
  const w = video.videoWidth || 3, h = video.videoHeight || 4, [, , , ch] = crop(video, w, h);
  const half = Math.tan(65 * Math.PI / 360) * (ch / Math.max(w, h)) / (S.hwZoom ? S.zoom : 1);
  return 2 * Math.atan(half) * 180 / Math.PI;
}

/* ---------- 분석 반복 ---------- */
let tick = 0;
const smoothPose = (p) => { // 떨림을 줄인다
  if (!p) return (S.smooth = null);
  const q = S.smooth; if (!q) return (S.smooth = p);
  return (S.smooth = p.map((v, i) => ({ x: q[i].x * .5 + v.x * .5, y: q[i].y * .5 + v.y * .5, visibility: v.visibility })));
};
function loop() {
  if (!S.running) return;
  const t0 = performance.now();
  if (video.readyState >= 2 && !S.busy && $('result').hidden) {
    try {
      if (S.mode === 'video' && tick % 12 === 0) { follow(video, video.videoWidth, video.videoHeight); S.smooth = null; }
      wx.drawImage(video, ...crop(video, video.videoWidth, video.videoHeight), 0, 0, 480, 640);
      const pose = smoothPose(V.readPose(work));
      tick++;
      if (!pose) S.face = S.light = null;
      else if (tick % 2 === 0) { S.face = V.readFace(work, pose); S.light = V.readLight(work, pose, S.face); }
      update(pose);
    } catch (e) { console.warn(e); }
  }
  setTimeout(() => requestAnimationFrame(loop), Math.max(0, 60 - (performance.now() - t0)));
}
// 폰 기울기와 렌즈는 실시간 카메라일 때만 알 수 있다
const lens = () => S.mode === 'camera' ? { tilt: S.tilt, fovV: fovV(), still: false } : { tilt: null, fovV: 65, still: true };
function update(pose) {
  const now = performance.now();
  let r = analyze({ pose, face: S.face, light: S.light, ...lens(), shot: S.shot === 'auto' ? undefined : S.shot, flip: S.facing === 'user' });
  if (r.person && S.shot === 'auto') { // 자동 선택이 앞뒤로 왔다 갔다 하지 않게 1초는 유지
    if (r.shot === S.autoShot) S.autoSince = now;
    else if (S.still || now - S.autoSince > 1000) { S.autoShot = r.shot; S.autoSince = now; }
    if (r.shot !== S.autoShot) r = analyze({ pose, face: S.face, light: S.light, ...lens(), shot: S.autoShot, flip: S.facing === 'user' });
  }
  S.last = r;
  // 문구는 고쳐졌거나 1.2초가 지났을 때만 바꾼다
  const cur = S.tip && r.checks.find((c) => c.id === S.tip.id);
  if (!S.tip || S.still || r.tip.id === S.tip.id || r.tip.id === 'none' || !cur || cur.ok >= 0.8 || now - S.tipAt > 1200) { if (S.tip?.id !== r.tip.id) S.tipAt = now; S.tip = r.tip; }
  S.score = S.still ? r.score : Math.round(S.score * .6 + r.score * .4);
  draw(r);
  if (S.still) {
    $('more').replaceChildren(...r.checks.filter((c) => c.ok < .72 && c.id !== r.tip.id).slice(0, 3).map((c) => Object.assign(document.createElement('li'), { textContent: c.who === 'her' ? `“${c.text}”` : c.text })));
    return;
  }
  if (S.mode === 'camera' && r.ready) { S.readySince ||= now; if (S.auto && S.armed && now - S.readySince > 650) shoot(); } else S.readySince = 0;
}

/* ---------- 그리기 ---------- */
const ARROW = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], high: [0, -1], low: [0, 1], turnL: [-1, 0], turnR: [1, 0], chinUp: [0, -1], chinDown: [0, 1] };
const ICON = { back: 'M30 20v20H10M70 20v20h20M30 80V60H10M70 80V60h20', closer: 'M10 30V10h20M90 30V10H70M10 70v20h20M90 70v20H70', swap: 'M15 35h65L62 17M85 65H20l18 18', cw: 'M20 60a32 32 0 1 1 12 18M84 26v20H64', ccw: 'M80 60a32 32 0 1 0-12 18M16 26v20h20', turn: 'M20 45q30 26 60 0M80 45l-4 20M80 45l-20-2' };
let shownArrow;
function setArrow(k) {
  if (S.facing === 'user' && !S.still) k = { cw: 'ccw', ccw: 'cw' }[k] || k;
  if (k === shownArrow) return; shownArrow = k;
  if (!k) { $('arrow').innerHTML = ''; return; }
  let [x, y] = ARROW[k] || [0, 0]; if (S.facing === 'user' && !S.still) x = -x;
  const d = ARROW[k] ? 'M12 50h76M62 24l26 26-26 26' : ICON[k];
  const rot = ARROW[k] ? Math.atan2(y, x) * 57.3 : 0;
  $('arrow').innerHTML = `<svg viewBox="0 0 100 100" style="--x:${x};--y:${y}"><path transform="rotate(${rot} 50 50)" d="${d}"/></svg>`;
}
function draw(r) {
  const dpr = Math.min(2, devicePixelRatio || 1), w = over.width = over.clientWidth * dpr, h = over.height = over.clientHeight * dpr;
  $('tip').className = r.person && S.tip.id === 'ready' ? 'ready' : S.tip.who === 'her' ? 'her' : '';
  $('who').textContent = S.tip.who === 'her' ? '이렇게 말하세요' : '';
  $('tipText').textContent = S.still && S.tip.id === 'ready' ? '잘 찍었어요. 고칠 데가 없어요' : S.tip.text;
  setArrow(S.tip.arrow);
  const sc = r.person ? S.score : 0; $('score').textContent = sc; $('ring').style.strokeDasharray = `${sc} 100`;
  if (!r.person) return;
  ox.lineWidth = 3 * dpr; ox.lineCap = 'round'; ox.shadowColor = '#0008'; ox.shadowBlur = 5 * dpr;
  const f = S.face, b = r.body, hy = f ? f.chin.y - f.top.y : b.torso * .42; // 얼굴 길이
  const good = r.checks.filter((c) => ['size', 'vertical', 'horizontal'].includes(c.id)).every((c) => c.ok >= .72);
  // 목표 자리
  if (!good) {
    ox.strokeStyle = '#fff'; ox.setLineDash([9 * dpr, 9 * dpr]);
    let ty = r.target.eye, th = hy;
    if (r.shot === 'full') { const k = SHOTS.full.size / Math.max(.2, b.height); if (!b.sitting) th = hy * k; ty = r.target.feet - (b.feet - b.eye.y) * (b.sitting ? 1 : k); line(.22, r.target.feet, .78); }
    else if (r.shot === 'half') th = hy * SHOTS.half.size / Math.max(.1, b.torso); else th = SHOTS.face.size;
    oval(r.target.x, ty, th);
    ox.setLineDash([]);
  }
  ox.strokeStyle = good ? '#ffd93b' : '#ff6f91'; oval(b.eye.x, b.eye.y, hy);
  if (r.shot === 'full' && b.feet < 1) line(b.x - .16, b.feet, b.x + .16);
  function oval(x, y, len) { ox.beginPath(); ox.ellipse(x * w, y * h, len * h * .56, len * h * .74, 0, 0, 7); ox.stroke(); }
  function line(x0, y, x1) { ox.beginPath(); ox.moveTo(x0 * w, y * h); ox.lineTo(x1 * w, y * h); ox.stroke(); }
}

/* ---------- 촬영: 5장을 이어 찍고 가장 좋은 한 장을 고른다 ---------- */
const N = 5, pool = Array.from({ length: N }, () => document.createElement('canvas'));
let photos = [], picked = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function shoot() {
  if (S.mode === 'video') video.pause();
  if (S.busy || !S.running) return;
  S.busy = true; S.armed = false; S.readySince = 0; $('shutter').disabled = true;
  try {
    const box = crop(video, video.videoWidth, video.videoHeight), H = Math.round(Math.min(2560, box[3])), W = Math.round(H * ASPECT), pose = S.last?.person ? S.smooth : null, gBase = S.light?.face;
    $('flash').classList.add('on'); setTimeout(() => $('flash').classList.remove('on'), 60);
    for (const c of pool) { c.width = W; c.height = H; c.getContext('2d', { willReadFrequently: true }).drawImage(video, ...box, 0, 0, W, H); if (S.mode === 'video') await seek(Math.min(video.duration - .05, video.currentTime + .1)); else await wait(130); }
    const info = pool.map((c) => { const f = pose && V.readFace(c, pose); return { blink: f?.blink, smile: f?.smile, sharp: f ? V.readSharp() : 1, luma: f ? V.readLight(c, pose, f).face : gBase }; });
    const order = rankBurst(info);
    clearPhotos();
    const gamma = gammaFor(info[order[0].i].luma), mirror = S.facing === 'user';
    for (const { i } of order) {
      finish(pool[i].getContext('2d'), W, H, { gamma, classic: S.classic });
      const blob = await new Promise((r) => pool[i].toBlob(r, 'image/jpeg', .93)); photos.push({ blob, url: URL.createObjectURL(blob), info: info[i] }); await wait(0);
    }
    pool.forEach((c) => { c.width = c.height = 1; }); // 아이폰 메모리를 돌려준다
    const shut = info.filter((x) => x.blink > .45).length;
    const why = pose ? `${N}장 중 ${shut && info[order[0].i].blink <= .45 ? '눈을 감지 않고 ' : ''}가장 선명하고 표정이 좋은 한 장이에요` : `${N}장을 찍었어요. 마음에 드는 걸 고르세요`;
    photos.forEach((p) => { p.why = why; }); openResult();
  } catch (e) { console.warn(e); S.armed = true; } finally { S.busy = false; $('shutter').disabled = false; }
}
const clearPhotos = () => { photos.forEach((p) => URL.revokeObjectURL(p.url)); photos = []; };
function openResult() {
  $('thumbs').replaceChildren(...photos.map((p, i) => { const b = document.createElement('button'), im = new Image(); im.src = p.url; im.alt = `${i + 1}번째 사진`; b.append(im); b.onclick = () => choose(i); return b; }));
  $('again').textContent = S.mode === 'video' ? '영상으로' : '다시 찍기'; choose(0); $('saveMsg').textContent = ''; $('result').hidden = false;
}
function choose(i) { picked = i; $('why').textContent = photos[i].why; $('best').src = photos[i].url; [...$('thumbs').children].forEach((b, k) => b.setAttribute('aria-pressed', k === i)); }
$('shutter').onclick = () => { if (!S.still) shoot(); };
$('again').onclick = () => { $('result').hidden = true; if (S.mode === 'video') video.play().catch(() => {}); setTimeout(() => { S.armed = true; }, 1500); };
$('save').onclick = async () => {
  const p = photos[picked], t = new Date(), z = (n) => String(n).padStart(2, '0');
  const name = `namchin_${t.getFullYear()}${z(t.getMonth() + 1)}${z(t.getDate())}_${z(t.getHours())}${z(t.getMinutes())}${z(t.getSeconds())}.jpg`;
  try {
    { const file = new File([p.blob], name, { type: 'image/jpeg' }); if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] }); else Object.assign(document.createElement('a'), { href: p.url, download: name }).click(); }
    $('saveMsg').textContent = '저장했어요';
  } catch (e) { $('saveMsg').textContent = e?.code === 'declined' || e?.name === 'AbortError' ? '' : '사진을 길게 눌러서 저장해 주세요'; }
};

/* ---------- 버튼 ---------- */
const SH = [['auto', '자동'], ...Object.entries(SHOTS).map(([k, v]) => [k, v.name])];
$('shots').replaceChildren(...SH.map(([k, n]) => { const b = document.createElement('button'); b.textContent = n; b.setAttribute('aria-pressed', k === S.shot); b.onclick = () => { S.shot = k; S.tip = null; [...$('shots').children].forEach((x) => x.setAttribute('aria-pressed', x === b)); if (S.still) readStill(); }; return b; }));
const toggle = (id, key) => { $(id).onclick = () => { S[key] = !S[key]; $(id).setAttribute('aria-pressed', S[key]); }; };
toggle('auto', 'auto'); toggle('classic', 'classic');
$('zoom').onclick = () => { S.zoom = S.zoom === 1 ? 2 : 1; $('zoom').textContent = `${S.zoom}x`; if (S.hwZoom) S.track.applyConstraints({ advanced: [{ zoom: S.zoom }] }).catch(() => {}); else video.style.scale = S.zoom; };
$('flip').onclick = async () => { S.facing = S.facing === 'user' ? 'environment' : 'user'; shownArrow = undefined; try { await openCamera(); } catch { S.facing = S.facing === 'user' ? 'environment' : 'user'; await openCamera().catch(() => $('exit').click()); } };

/* ---------- 찍어 둔 사진 ---------- */
$('pick').onclick = () => $('file').click();
$('pickV').onclick = () => $('fileV').click();
$('file').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  $('err').hidden = true; $('pick').disabled = $('pickV').disabled = true;
  try {
    const im = $('still'); im.src = URL.createObjectURL(file); await im.decode(); await boot();
    stopCamera(); setMode('photo'); show('cam'); readStill();
  } catch (x) { console.warn(x); fail('이 사진을 열지 못했어요. 다른 사진을 골라 주세요.'); } finally { $('pick').disabled = $('pickV').disabled = false; }
};
function readStill() {
  const im = $('still'); for (let i = 0; i < 3; i++) follow(im, im.naturalWidth, im.naturalHeight);
  wx.drawImage(im, ...crop(im, im.naturalWidth, im.naturalHeight), 0, 0, 480, 640);
  let pose; for (let i = 0; i < 4; i++) pose = V.readPose(work); // 추적이 자리를 잡게 몇 번 읽는다
  S.smooth = pose; S.face = pose && V.readFace(work, pose); S.light = pose && V.readLight(work, pose, S.face); update(pose);
}

/* ---------- 영상 ---------- */
S.gen = 0;
$('fileV').onchange = async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  $('err').hidden = true; $('pick').disabled = $('pickV').disabled = true;
  try {
    stopCamera(); setMode('video');
    video.loop = true; video.src = URL.createObjectURL(file);
    // 아이폰은 누른 직후에 재생을 시작해 둬야 나중에 화면을 읽을 수 있다
    const playing = video.play(); await new Promise((ok, no) => { if (video.readyState >= 2) ok(); video.onloadeddata = ok; video.onerror = no; setTimeout(no, 20000, { type: 'error' }); });
    await playing.catch(() => {}); await boot();
    show('cam'); video.play().catch(() => {}); S.gen++; S.running = true; loop();
  } catch (x) { console.warn(x); stopCamera(); fail(video.error || x?.type === 'error' ? '이 영상을 열지 못했어요. 다른 영상을 골라 주세요.' : '준비하다 멈췄어요. 인터넷 연결을 확인하고 다시 골라 주세요.'); } finally { $('pick').disabled = $('pickV').disabled = false; }
};
const seek = (t) => new Promise((ok) => { const done = () => { clearTimeout(id); video.removeEventListener('seeked', done); requestAnimationFrame(() => ok()); }, id = setTimeout(done, 2500); video.addEventListener('seeked', done); video.currentTime = t; });
/** 영상을 최대 48곳에서 읽어 점수를 매기고, 서로 떨어진 가장 좋은 5장면을 고른다 */
async function findBest() {
  if (S.busy) return; S.busy = true; const gen = S.gen; video.pause(); $('next').disabled = $('shutter').disabled = true;
  try {
    const D = video.duration, n = Math.max(6, Math.min(48, Math.ceil(D / .3))), found = [], w = video.videoWidth, h = video.videoHeight;
    for (let i = 0; i < n; i++) {
      $('next').textContent = `찾는 중 ${Math.round(i / n * 100)}%`;
      const t = (i + .5) * D / n; await seek(t); if (gen !== S.gen) return;
      follow(video, w, h); wx.drawImage(video, ...crop(video, w, h), 0, 0, 480, 640);
      V.readPose(work); const pose = V.readPose(work); if (!pose) continue; // 두 번 읽어 앞 장면의 자취를 지운다
      const face = V.readFace(work, pose), sharp = face ? V.readSharp() : 0, light = V.readLight(work, pose, face);
      const r = analyze({ pose, face, light, ...lens(), shot: S.shot === 'auto' ? undefined : S.shot });
      found.push({ t, score: r.score, tip: r.tip, blink: face?.blink, smile: face?.smile, sharp, luma: light?.face, pan: S.pan });
    }
    if (!found.length) { S.tip = null; $('tipText').textContent = '영상에서 사람을 찾지 못했어요'; await wait(1800); return; }
    const q = new Map(rankBurst(found).map((o) => [found[o.i], o.value]));
    found.sort((a, b) => (b.score / 100 + q.get(b)) - (a.score / 100 + q.get(a)));
    const best = []; for (const f of found) if (best.length < N && best.every((b) => Math.abs(b.t - f.t) >= Math.min(.6, D / 12))) best.push(f);
    clearPhotos();
    const c = pool[0];
    for (const f of best) {
      await seek(f.t); if (gen !== S.gen) return; S.pan = f.pan;
      const box = crop(video, w, h), H = Math.round(Math.min(2560, box[3])), W = Math.round(H * ASPECT); c.width = W; c.height = H;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(video, ...box, 0, 0, W, H); finish(g, W, H, { gamma: gammaFor(f.luma), classic: S.classic });
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', .93));
      photos.push({ blob, url: URL.createObjectURL(blob), why: `${Math.floor(f.t / 60)}분 ${(f.t % 60).toFixed(1)}초, ${f.score}점. ${f.tip.id === 'ready' ? '고칠 데가 없어요' : `다음엔: ${f.tip.text}`}` });
    }
    c.width = c.height = 1; openResult();
  } catch (e) { console.warn(e); } finally { S.busy = false; S.smooth = null; $('next').disabled = $('shutter').disabled = false; if (S.mode === 'video') { $('next').textContent = '잘 나온 순간 찾기'; if ($('result').hidden && gen === S.gen) video.play().catch(() => {}); } }
}
$('next').onclick = () => S.mode === 'photo' ? $('file').click() : findBest();
if (self.__test) self.__app = { S, V, analyze, shoot };
