// 카메라 화면에서 몸·얼굴·빛을 읽는다. 모든 계산은 폰 안에서 끝나고 사진은 어디로도 보내지 않는다.
const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0', MODELS = 'https://storage.googleapis.com/mediapipe-models';
let poseNet, faceNet, lastTs = 0;

async function load(path, onBytes) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  const parts = [], rd = r.body.getReader();
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); onBytes(value.length); }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

const TOTAL = 5777746 + 3758596;
export async function init(onProgress) {
  let got = 0; const tick = (n) => { got += n; onProgress(Math.min(1, got / TOTAL)); };
  const { PoseLandmarker, FaceLandmarker } = await import(`${CDN}/vision_bundle.mjs`);
  const [poseBuf, faceBuf] = await Promise.all([load(`${MODELS}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`, tick), load(`${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`, tick)]);
  const wasm = { wasmLoaderPath: `${CDN}/wasm/vision_wasm_internal.js`, wasmBinaryPath: `${CDN}/wasm/vision_wasm_internal.wasm` };
  const make = async (delegate) => {
    // 모델 버퍼는 한 번 쓰면 비워질 수 있어 매번 복사해서 넘긴다
    const p = await PoseLandmarker.createFromOptions(wasm, { baseOptions: { modelAssetBuffer: poseBuf.slice(), delegate }, runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.55, minTrackingConfidence: 0.55 });
    const f = await FaceLandmarker.createFromOptions(wasm, { baseOptions: { modelAssetBuffer: faceBuf.slice(), delegate }, runningMode: 'IMAGE', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
    return [p, f];
  };
  try { [poseNet, faceNet] = await make('GPU'); } catch (e) { console.warn('GPU 사용 불가, CPU로 전환', e); [poseNet, faceNet] = await make('CPU'); }
}

const faceCv = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
const faceCx = faceCv.getContext('2d', { willReadFrequently: true });

export function readPose(canvas) {
  const ts = Math.max(lastTs + 1, Math.round(performance.now())); lastTs = ts;
  const r = poseNet.detectForVideo(canvas, ts);
  return r.landmarks[0] || null;
}

/** 자세에서 얼굴 자리를 찾아 그 부분만 확대해서 읽는다. 전신처럼 얼굴이 작을 때도 잡히게 하려는 것. */
export function readFace(canvas, pose) {
  const W = canvas.width, H = canvas.height;
  let box = { x: 0, y: 0, s: Math.max(W, H) };
  if (pose) {
    const xs = pose.slice(0, 11).map((p) => p.x * W), ys = pose.slice(0, 11).map((p) => p.y * H);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const shW = Math.hypot((pose[11].x - pose[12].x) * W, (pose[11].y - pose[12].y) * H);
    const torso = Math.hypot(((pose[11].x + pose[12].x) - (pose[23].x + pose[24].x)) / 2 * W, ((pose[11].y + pose[12].y) - (pose[23].y + pose[24].y)) / 2 * H);
    const s = Math.max(24, 2.6 * (Math.max(...xs) - Math.min(...xs)), 1.05 * shW, 0.85 * torso);
    box = { x: cx - s / 2, y: cy - s / 2, s };
  }
  faceCx.fillStyle = '#777'; faceCx.fillRect(0, 0, 256, 256);
  faceCx.drawImage(canvas, box.x, box.y, box.s, box.s, 0, 0, 256, 256);
  const r = faceNet.detect(faceCv), q = r.faceLandmarks[0];
  if (!q) return null;
  const P = (i) => ({ x: (box.x + q[i].x * box.s) / W, y: (box.y + q[i].y * box.s) / H });
  const m = r.facialTransformationMatrixes[0]?.data, deg = 180 / Math.PI;
  const bs = Object.fromEntries((r.faceBlendshapes[0]?.categories || []).map((c) => [c.categoryName, c.score]));
  const irisL = P(468), irisR = P(473);
  return {
    eye: { x: (irisL.x + irisR.x) / 2, y: (irisL.y + irisR.y) / 2 },
    top: P(10), chin: P(152),
    ipd: Math.hypot((irisL.x - irisR.x) * W, (irisL.y - irisR.y) * H) / H,
    // 얼굴이 향하는 방향: yaw>0 화면 오른쪽, pitch>0 위쪽
    yaw: m ? Math.atan2(m[8], m[10]) * deg : 0,
    pitch: m ? Math.asin(Math.max(-1, Math.min(1, m[9]))) * deg : 0,
    roll: Math.atan2((irisR.y - irisL.y) * H, (irisR.x - irisL.x) * W) * deg,
    blink: Math.max(bs.eyeBlinkLeft ?? 0, bs.eyeBlinkRight ?? 0),
    smile: ((bs.mouthSmileLeft ?? 0) + (bs.mouthSmileRight ?? 0)) / 2,
    pts: q.map((v) => ({ x: v.x * 256, y: v.y * 256 })), // 빛·선명도 계산용 (얼굴 캔버스 좌표)
  };
}

const luma = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

/** readFace 직후에 부른다. 얼굴 좌우·눈두덩·날아간 부분과 배경 밝기를 잰다. */
export function readLight(canvas, pose, face) {
  if (!face) return null;
  const d = faceCx.getImageData(0, 0, 256, 256).data, p = face.pts;
  const fh = Math.hypot(p[10].x - p[152].x, p[10].y - p[152].y), r = Math.max(2, Math.round(fh * 0.06));
  let blown = 0, n = 0;
  const patch = (i) => {
    let s = 0, k = 0;
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      const X = Math.round(p[i].x + x), Y = Math.round(p[i].y + y);
      if (X < 0 || Y < 0 || X > 255 || Y > 255) continue;
      const v = luma(d, (Y * 256 + X) * 4); s += v; k++; n++; if (v > 248) blown++;
    }
    return k ? s / k : 0;
  };
  const A = patch(50), B = patch(280), fore = patch(151), under = (patch(230) + patch(450)) / 2;
  const [left, right] = p[50].x < p[280].x ? [A, B] : [B, A];
  // 배경: 사람 상자 바깥
  const W = canvas.width, H = canvas.height, g = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const xs = pose.map((q) => q.x), x0 = Math.min(...xs) - 0.06, x1 = Math.max(...xs) + 0.06, y0 = Math.min(...pose.map((q) => q.y)) - 0.08;
  let bs = 0, bn = 0;
  for (let y = 4; y < H; y += 10) for (let x = 4; x < W; x += 10)
    if (x / W < x0 || x / W > x1 || y / H < y0) { bs += luma(g, (y * W + x) * 4); bn++; }
  const faceL = (left + right + fore) / 3;
  return { face: faceL, left, right, socket: under / Math.max(1, (left + right) / 2), blown: blown / Math.max(1, n), bg: bn > 40 ? bs / bn : faceL };
}

/** 얼굴 부분의 선명도 (라플라시안 분산) */
export function readSharp() {
  const d = faceCx.getImageData(48, 48, 160, 160).data, g = new Float32Array(25600);
  for (let i = 0; i < 25600; i++) g[i] = luma(d, i * 4);
  let s = 0, s2 = 0, n = 0;
  for (let y = 1; y < 159; y++) for (let x = 1; x < 159; x++) {
    const i = y * 160 + x, v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - 160] - g[i + 160]; s += v; s2 += v * v; n++;
  }
  return s2 / n - (s / n) ** 2;
}
