// 촬영 가이드 엔진. 화면이나 카메라에 의존하지 않는 순수 계산만 둔다.
// 좌표는 모두 3:4 세로 사진 기준 0~1 (x: 왼→오, y: 위→아래). 폭:높이 = 3:4.
// 네이티브 앱으로 옮길 때 이 파일의 규칙과 숫자를 그대로 옮기면 된다.

export const ASPECT = 3 / 4;
const L = { nose: 0, lEar: 7, rEar: 8, lSh: 11, rSh: 12, lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnk: 27, rAnk: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32 };
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
// 세로 길이 단위로 잰 거리 (x는 화면비로 환산)
const dist = (a, b) => Math.hypot((a.x - b.x) * ASPECT, a.y - b.y);
// 범위 [lo,hi] 안이면 1, 벗어나면 soft만큼에 걸쳐 0까지
export const band = (v, lo, hi, soft) => v < lo ? clamp(1 - (lo - v) / soft) : v > hi ? clamp(1 - (v - hi) / soft) : 1;

export const SHOTS = {
  full: { name: '전신', eyeY: null, size: 0.68 },
  half: { name: '반신', eyeY: 0.29, size: 0.36 },
  face: { name: '얼굴', eyeY: 0.40, size: 0.32 },
};

/** 랜드마크 → 몸의 치수. face는 없어도 된다(멀거나 뒤돌았을 때). */
export function measureBody(pose, face) {
  if (!pose) return null;
  const p = pose, vis = (i) => p[i].visibility ?? 1;
  const sh = mid(p[L.lSh], p[L.rSh]), hip = mid(p[L.lHip], p[L.rHip]);
  const knee = mid(p[L.lKnee], p[L.rKnee]), ank = mid(p[L.lAnk], p[L.rAnk]);
  const torso = dist(sh, hip);
  const eye = face ? face.eye : mid(p[2], p[5]);
  // 정수리: 얼굴 점이 있으면 턱~이마 길이로, 없으면 몸통 비율로 추정
  const headTop = face ? face.top.y - 0.22 * (face.chin.y - face.top.y) : eye.y - 0.27 * torso;
  const feet = Math.max(p[L.lHeel].y, p[L.rHeel].y, p[L.lToe].y, p[L.rToe].y);
  const inside = (i, m = 0.985) => p[i].y < m && vis(i) > 0.5;
  const sitting = Math.abs(knee.y - hip.y) < 0.45 * torso;
  return {
    sh, hip, knee, ank, eye, torso, headTop, feet, sitting,
    height: feet - headTop,
    x: face ? (eye.x * 0.6 + sh.x * 0.4) : (p[L.nose].x * 0.5 + sh.x * 0.5),
    legRatio: (feet - hip.y) / Math.max(0.01, feet - headTop),
    ankleIn: (inside(L.lAnk) || inside(L.rAnk)),
    kneeIn: (inside(L.lKnee, 0.97) || inside(L.rKnee, 0.97)),
    hipIn: hip.y < 0.97 && (vis(L.lHip) > 0.5 || vis(L.rHip) > 0.5),
    // 어깨가 카메라를 정면으로 볼수록 1에 가깝다
    square: clamp(Math.abs(p[L.lSh].x - p[L.rSh].x) * ASPECT / Math.max(0.01, torso) / 0.72),
    shoulderTilt: Math.atan2(p[L.lSh].y - p[L.rSh].y, Math.abs(p[L.lSh].x - p[L.rSh].x) * ASPECT) * 180 / Math.PI,
  };
}

export function pickShot(b) {
  if (b.ankleIn || b.kneeIn) return 'full';
  if (b.hipIn) return 'half';
  return 'face';
}

/** 두 눈동자 거리(평균 약 63mm)로 카메라~얼굴 거리(m)를 어림한다. fovV: 현재 줌에서의 세로 화각(도) */
export function faceDistance(ipd, yawDeg, fovV) {
  const real = 0.063 * Math.max(0.5, Math.cos(yawDeg * Math.PI / 180));
  return real / (ipd * 2 * Math.tan(fovV * Math.PI / 360));
}

/**
 * 검사 목록. 앞에 있을수록 먼저 안내한다 (자리 → 거리 → 구도 → 폰 각도 → 포즈).
 * in: {pose, face, light, tilt:{pitch,roll}|null, fovV, shot:'auto'|..., flip}
 * who: 'me' = 찍는 사람이 움직임, 'her' = 그대로 읽어 주면 되는 말
 */
export function analyze(s) {
  if (!s.pose) return { person: false, score: 0, checks: [], shot: null, tip: { id: 'none', who: 'me', text: '여자친구를 화면에 담아 주세요', arrow: null } };
  const b = measureBody(s.pose, s.face);
  const shot = s.shot && s.shot !== 'auto' ? s.shot : pickShot(b);
  const f = s.face, li = s.light, t = s.tilt, c = [];
  const LEFT = s.flip ? '오른쪽' : '왼쪽', RIGHT = s.flip ? '왼쪽' : '오른쪽';
  const add = (id, weight, ok, who, text, arrow = null) => c.push({ id, weight, ok: clamp(ok), who, text, arrow });

  // 1. 빛: 자리를 옮겨야 하는 문제라 가장 먼저
  if (li) {
    const back = li.bg / Math.max(1, li.face);
    if (li.face < 55 && back < 1.6) add('dark', 16, clamp((li.face - 20) / 60), 'me', '너무 어두워요. 밝은 곳으로 옮겨요');
    else add('backlit', 16, band(back, 0, 1.55, 1.1), 'me', '역광이에요. 서로 자리를 바꿔서 서요', 'swap');
    add('harsh', 10, band(li.blown, 0, 0.06, 0.2), 'me', '햇빛이 너무 세요. 그늘로 옮겨요');
    const lr = (li.left - li.right) / Math.max(1, (li.left + li.right) / 2);
    add('side', 8, band(Math.abs(lr), 0, 0.38, 0.5), 'her',
      '밝은 쪽으로 얼굴을 살짝 돌려 봐', lr > 0 ? 'turnL' : 'turnR');
    add('socket', 5, band(li.socket, 0.62, 9, 0.3), 'her', '턱을 살짝 들고 하늘 쪽 빛을 받아 봐', 'chinUp');
  }

  // 2. 크기와 거리
  const T = SHOTS[shot], target = { shot };
  let size, lo, hi;
  if (shot === 'full') { size = b.height; [lo, hi] = b.sitting ? [0.42, 0.74] : [0.58, 0.78]; }
  else if (shot === 'half') { size = b.torso; [lo, hi] = [0.30, 0.43]; }
  else { size = f ? f.chin.y - f.top.y : b.torso * 0.5; [lo, hi] = [0.26, 0.39]; }
  const near = f ? faceDistance(f.ipd, f.yaw, s.fovV) : null;
  if (near && !s.still) // 이미 찍힌 사진은 어떤 렌즈인지 몰라서 거리를 따지지 않는다
    add('distort', 12, band(near, shot === 'face' ? 0.85 : 0.75, 99, 0.45), 'me', '너무 가까워서 얼굴이 휘어요. 한 걸음 물러나서 2배로 당겨요', 'back');
  add('size', 14, band(size, lo, hi, size < lo ? lo * 0.6 : hi * 0.6), 'me',
    size > hi ? '한 걸음 뒤로 가요' : (shot === 'face' ? '2배로 당기거나 조금 다가가요' : '한 걸음 다가가요'), size > hi ? 'back' : 'closer');

  // 3. 위치
  const lead = f && Math.abs(f.yaw) > 20 ? -Math.sign(f.yaw) * 0.07 : 0; // 바라보는 쪽을 비워 둔다
  target.x = 0.5 + lead;
  const dx = b.x - target.x;
  let dy; // 양수: 인물이 목표보다 아래
  if (shot === 'full') { target.feet = 0.93; dy = b.feet - target.feet; }
  else { target.eye = T.eyeY; dy = b.eye.y - T.eyeY; }
  const tol = shot === 'full' ? 0.05 : 0.065;
  const cut = shot === 'full' && b.feet > 0.985;
  add('vertical', 14, cut ? 0.2 : band(dy, -tol, tol, 0.2), 'me',
    cut ? '발이 잘렸어요. 폰을 아래로 내려요' : dy > 0 ? '폰을 아래로 내려요' : '폰을 위로 올려요', dy > 0 || cut ? 'down' : 'up');
  add('horizontal', 9, band(Math.abs(dx), 0, 0.07, 0.25), 'me',
    `폰을 ${dx > 0 ? RIGHT : LEFT}으로 돌려요`, dx > 0 ? 'right' : 'left');

  // 4. 폰 각도. pitch>0 = 내려다봄
  if (t) {
    if (Math.abs(t.roll) < 35) add('roll', 6, band(Math.abs(t.roll), 0, 2.5, 8), 'me',
      `폰이 기울었어요. ${t.roll > 0 ? '시계' : '반시계'} 방향으로 살짝`, t.roll > 0 ? 'cw' : 'ccw');
    if (shot === 'full') add('pitch', 10, band(t.pitch, -9, 5, 18), 'me',
      t.pitch > 0 ? '폰을 배꼽 높이로 낮추고 똑바로 세워요. 다리가 길어져요' : '폰을 덜 눕혀요. 똑바로 세워요', t.pitch > 0 ? 'low' : 'up');
    else add('pitch', 7, band(t.pitch, -4, 18, 16), 'me',
      t.pitch < 0 ? '폰을 눈높이까지 올려요' : '너무 내려다봐요. 눈높이로 낮춰요', t.pitch < 0 ? 'high' : 'low');
  } else if (shot === 'full' && !b.sitting) {
    add('pitch', 10, band(b.legRatio, 0.49, 1, 0.08), 'me', '폰을 배꼽 높이로 낮춰요. 다리가 길어져요', 'low');
  }

  // 5. 포즈: 여자친구에게 그대로 읽어 줄 말
  if (f) {
    if (shot !== 'face') add('square', 4, band(b.square, 0, 0.86, 0.5), 'her', '몸만 살짝 옆으로 틀어 봐', 'turn');
    add('chin', 5, band(f.pitch, -14, 9, 14), 'her', f.pitch > 0 ? '턱을 살짝 당겨 봐' : '고개를 살짝 들어 봐', f.pitch > 0 ? 'chinDown' : 'chinUp');
    if (shot === 'face') add('head', 3, band(Math.abs(f.roll), 0, 14, 14), 'her', '고개를 조금만 세워 봐');
    add('blink', 3, 1 - clamp((f.blink - 0.45) / 0.3), 'her', '눈 크게 뜨고, 하나 둘 셋');
  } else add('noface', 6, 0.5, 'her', '얼굴을 카메라 쪽으로 살짝 돌려 봐');

  const total = c.reduce((a, k) => a + k.weight, 0);
  // 큰 문제 하나가 평균에 묻히지 않게, 가장 나쁜 항목(가벼운 포즈 항목 제외)으로 점수를 깎는다
  const worst = Math.min(1, ...c.filter((k) => k.weight >= 8).map((k) => k.ok));
  const score = Math.round(100 * c.reduce((a, k) => a + k.weight * k.ok, 0) / total * (0.55 + 0.45 * worst));
  const bad = c.find((k) => k.ok < 0.72);
  return {
    person: true, shot, body: b, target, distance: near, score, checks: c, ready: !bad && score >= 80,
    tip: bad || { id: 'ready', who: 'me', text: '지금이에요. 그대로 있어요', arrow: null },
  };
}

/** 연사한 사진 중 고르기. 눈 뜬 정도가 우선, 그다음 선명도와 표정. */
export function rankBurst(shots) {
  const maxSharp = Math.max(1e-6, ...shots.map((s) => s.sharp));
  return shots.map((s, i) => {
    const open = s.blink == null ? 0.5 : 1 - clamp((s.blink - 0.25) / 0.35);
    return { i, value: open * 0.5 + (s.sharp / maxSharp) * 0.32 + clamp((s.smile ?? 0) / 0.5) * 0.18 };
  }).sort((a, b) => b.value - a.value);
}

/** 얼굴 밝기를 보고 사진 전체에 줄 감마를 정한다. 과하지 않게 0.72~1.12 */
export function gammaFor(faceLuma) {
  if (!faceLuma) return 1;
  const want = clamp(faceLuma, 118, 178) / 255, have = clamp(faceLuma, 12, 243) / 255;
  return clamp(Math.log(want) / Math.log(have), 0.72, 1.12);
}
