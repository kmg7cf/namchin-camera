// node --test engine.test.mjs
import test from 'node:test'; import assert from 'node:assert/strict';
import { analyze, measureBody, faceDistance, rankBurst, gammaFor } from './engine.js';
// 서 있는 사람: top~feet 비율로 만든 가상의 자세
const person = ({ top = .27, feet = .93, x = .5, sq = .1 } = {}) => {
  const h = feet - top, y = (r) => top + r * h, p = Array.from({ length: 33 }, () => ({ x, y: y(.09), visibility: 1 }));
  const put = (l, r, ry, w) => { p[l] = { x: x + w, y: y(ry), visibility: 1 }; p[r] = { x: x - w, y: y(ry), visibility: 1 }; };
  put(2, 5, .075, .012); put(7, 8, .08, .03); put(11, 12, .18, sq); put(23, 24, .47, .05); put(25, 26, .72, .05); put(27, 28, .95, .05); put(29, 30, .98, .05); put(31, 32, 1, .05);
  const face = { eye: { x, y: y(.075) }, top: { x, y: y(.03) }, chin: { x, y: y(.135) }, ipd: .037 * h, yaw: 0, pitch: 0, roll: 0, blink: .1, smile: .4 };
  return { pose: p, face };
};
const light = { face: 150, left: 150, right: 145, socket: .8, blown: 0, bg: 140 }, tilt = { pitch: 0, roll: 0 };
const go = (o = {}, e = {}) => analyze({ ...person(o), light, tilt, fovV: 65, ...e });
const tip = (r) => r.tip.id + '|' + (r.tip.arrow ?? '');

test('좋은 전신은 바로 찍는다', () => { const r = go(); assert.equal(r.shot, 'full'); assert.equal(tip(r), 'ready|'); assert.ok(r.ready, r.score); });
test('사람이 없으면 점수 0', () => { const r = analyze({ pose: null }); assert.equal(r.score, 0); assert.equal(r.person, false); });
test('역광이 구도보다 먼저', () => { assert.equal(go({ x: .8 }, { light: { ...light, face: 60, bg: 200 } }).tip.id, 'backlit'); });
test('어두움', () => assert.equal(go({}, { light: { ...light, face: 30, left: 30, right: 30, bg: 25 } }).tip.id, 'dark'));
test('옆에서 오는 빛은 밝은 쪽으로', () => { assert.equal(tip(go({}, { light: { ...light, left: 200, right: 90 } })), 'side|turnL'); assert.equal(tip(go({}, { light: { ...light, left: 90, right: 200 } })), 'side|turnR'); });
test('작으면 다가가고 크면 물러난다', () => { assert.equal(tip(go({ top: .6 })), 'size|closer'); assert.equal(tip(go({ top: .01 })), 'size|back'); });
test('치우친 쪽으로 폰을 돌린다, 셀카는 반대', () => { assert.equal(tip(go({ x: .75 })), 'horizontal|right'); assert.equal(tip(go({ x: .25 })), 'horizontal|left'); assert.match(go({ x: .75 }, { flip: true }).tip.text, /왼쪽/); });
test('발이 잘리면 폰을 내린다', () => assert.equal(tip(go({ top: .38, feet: 1.04 })), 'vertical|down'));
test('인물이 위에 있으면 폰을 올린다', () => assert.equal(tip(go({ top: .05, feet: .74 })), 'vertical|up'));
test('내려다보면 폰을 낮춘다', () => assert.equal(tip(go({}, { tilt: { pitch: 20, roll: 0 } })), 'pitch|low'));
test('기울기 방향', () => { assert.equal(tip(go({}, { tilt: { pitch: 0, roll: 9 } })), 'roll|cw'); assert.equal(tip(go({}, { tilt: { pitch: 0, roll: -9 } })), 'roll|ccw'); });
test('턱', () => { const p = person(); p.face.pitch = 20; assert.equal(tip(analyze({ ...p, light, tilt, fovV: 65 })), 'chin|chinDown'); });
test('큰 문제가 하나 있으면 점수가 크게 떨어진다', () => assert.ok(go({}, { light: { ...light, face: 60, bg: 220 } }).score < 65));
test('얼굴 거리: 가까울수록 작게, 1m 근처가 맞는다', () => { assert.ok(Math.abs(faceDistance(.063 / (2 * Math.tan(65 * Math.PI / 360)), 0, 65) - 1) < .01); assert.ok(faceDistance(.1, 0, 65) < .6); });
test('연사는 눈 감은 사진을 뒤로 보낸다', () => assert.equal(rankBurst([{ blink: .9, sharp: 9, smile: .9 }, { blink: .1, sharp: 7, smile: .2 }, { blink: .1, sharp: 2, smile: .2 }])[0].i, 1));
test('감마는 어두운 얼굴만 밝히고 범위를 지킨다', () => { assert.ok(gammaFor(70) < 1); assert.equal(gammaFor(150), 1); assert.ok(gammaFor(10) >= .72); assert.ok(gammaFor(240) > 1); });
test('앉은 자세를 알아본다', () => { const { pose, face } = person(); pose[25].y = pose[26].y = pose[23].y + .02; assert.ok(measureBody(pose, face).sitting); });
