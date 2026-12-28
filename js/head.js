// ============================================================
// head.js — "고개 숙임" 측정의 계산 (보고서에서 설명할 부분)
// 목 각도(angle.js)와는 다른 값이다. 목 각도는 어깨→귀, 머리 각도는 귀→눈으로 잰다.
// ============================================================
//
// [머리 각도의 정의]
//   카메라에 보이는 쪽의 "귀 → 눈"으로 그은 선이 "수평선"과 이루는 각도.
//
//      귀 ●─────────── 수평선
//           \ θ
//             \            θ = 머리 각도. 눈이 귀보다 아래로 내려가면 +, 위로 올라가면 −
//               ● 눈
//
// [계산 원리]
//   귀에서 눈으로 가는 벡터를 (수평으로 간 거리, 아래로 간 거리)로 나눈다.
//     수평 = |눈x − 귀x|   ← 절댓값이라 왼쪽을 보든 오른쪽을 보든 같은 값이 나온다
//     아래 = 눈y − 귀y     ← 사진 좌표는 y가 아래로 갈수록 커지므로 그대로 빼면 된다
//     θ = atan2(아래, 수평)
//   폰이 기울었을 때는 목 각도와 똑같이 "진짜 위쪽" u로 바꿔서 계산한다.
//     아래 = −(v · u),  수평 = |v × u|     (u = 사진의 바로 위쪽이면 위의 식과 같다)
//
// [고개 숙임 변화량]
//   정면을 볼 때도 귀와 눈의 높이가 달라서 머리 각도는 0°가 아니다 (사람마다 다르다).
//   그래서 정면을 보는 10초의 평균을 그 사람의 기준으로 삼고
//     고개 숙임 변화량 = 현재 머리 각도 − 기준
//   을 쓴다. +면 정면을 볼 때보다 더 숙인 것이다.
//
// [1·2·3분 시점의 값]
//   한순간의 값은 흔들리므로, 각 시점의 앞 5초와 뒤 5초(모두 10초)를 평균한다.
//   3분 시점의 뒤 5초까지 재야 하므로 실제 측정은 3분 5초 동안 한다.

import { IMAGE_UP, MIN_VISIBILITY, sideViewRatio, SideLock, upFromTilt } from "./angle.js";
import { round1, toCsv, kindLabel, sideLabel, tiltLabel } from "./stats.js";

/** 쓰는 랜드마크 [귀, 눈]. 재는 쪽도 이 두 점의 visibility로 정한다 */
export const HEAD_POINTS = { left: [7, 2], right: [8, 5] };

export const CONDITIONS = ["A", "B", "C", "D"];
export const POINT_MINUTES = [1, 2, 3]; // 값을 읽는 시점(분)
export const WINDOW_SEC = 5;            // 시점 앞뒤로 평균하는 시간(초)
export const HEAD_SEC = 3 * 60 + WINDOW_SEC;
const RETRY_PCT = 70;                   // 유효 데이터가 이보다 적으면 "다시 측정 권장"

/**
 * 머리 각도(도)를 구한다. 0 = 귀와 눈의 높이가 같음, + = 아래로 숙임, − = 위로 듦
 * @param {{x:number, y:number}} ear 귀의 위치 (픽셀 좌표, y는 아래로 갈수록 큼)
 * @param {{x:number, y:number}} eye 눈의 위치 (픽셀 좌표)
 * @param {{x:number, y:number}} [up] 사진 안에서 "진짜 위쪽" 방향 (길이 1)
 */
export function headAngleDeg(ear, eye, up = IMAGE_UP) {
  const vx = eye.x - ear.x;                           // 귀 → 눈 벡터
  const vy = eye.y - ear.y;
  const down = -(vx * up.x + vy * up.y);              // 내적의 반대: 아래로 간 거리
  const sideways = Math.abs(vx * up.y - vy * up.x);   // 외적의 크기: 수평으로 간 거리
  return (Math.atan2(down, sideways) * 180) / Math.PI;
}

/**
 * 한 장의 프레임에서 머리 각도를 잰다. (좌표는 0~1 비율이라 먼저 픽셀로 바꾼다)
 * @param {Array|null|undefined} landmarks 랜드마크 33개
 * @param {number} width  영상 가로 픽셀
 * @param {number} height 영상 세로 픽셀
 * @param {number|null} [tiltDeg] 카메라 기울기(도). 모르면 null → 보정하지 않음
 * @param {"left"|"right"|null} [side] 재는 쪽. null이면 이 프레임에서 더 잘 보이는 쪽
 */
export function measureHead(landmarks, width, height, tiltDeg = null, side = null) {
  if (!landmarks || landmarks.length < 13) return { ok: false, reason: "사람이 보이지 않아요" };
  const picked = side ?? new SideLock(HEAD_POINTS).update(landmarks) ?? "left";
  const vis = (i) => landmarks[i]?.visibility ?? 0;
  const [earAt, eyeAt] = HEAD_POINTS[picked];
  const otherOk = HEAD_POINTS[picked === "left" ? "right" : "left"].every((i) => vis(i) >= MIN_VISIBILITY);
  if (vis(earAt) < MIN_VISIBILITY) return { ok: false, reason: "귀가 잘 보이지 않아요", otherOk };
  if (vis(eyeAt) < MIN_VISIBILITY) return { ok: false, reason: "눈이 잘 보이지 않아요", otherOk };

  const px = (i) => ({ x: landmarks[i].x * width, y: landmarks[i].y * height });
  const ear = px(earAt);
  const eye = px(eyeAt);
  const up = tiltDeg == null ? IMAGE_UP : upFromTilt(tiltDeg);
  const shoulderAt = picked === "left" ? 11 : 12; // 옆모습인지 점검할 때만 쓴다
  return {
    ok: true,
    angle: headAngleDeg(ear, eye, up),
    side: picked,
    up,
    sideRatio: vis(shoulderAt) >= MIN_VISIBILITY ? sideViewRatio(landmarks, width, height, ear, px(shoulderAt)) : null,
    ear,
    eye,
  };
}

const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;

/**
 * 1초별 기록에서 1·2·3분 시점의 값과 그 평균을 구한다.
 * @param {Array<[t:number, angle:number|null, delta:number|null, valid:0|1, tilt:number|null]>} records
 * @param {number} base 정면 기준 머리 각도(도)
 */
export function summarizeHead(records, base) {
  const points = POINT_MINUTES.map((minute) => {
    const at = minute * 60;
    // t번째 줄은 (t−1)초~t초의 평균이다 → 시점 앞 5초 = at−4 … at, 뒤 5초 = at+1 … at+5
    const part = records.filter((r) => r[0] > at - WINDOW_SEC && r[0] <= at + WINDOW_SEC);
    const valid = part.filter((r) => r[3] === 1);
    // 10초를 끝까지 재지 못했거나, 그중 절반도 측정하지 못했으면 값을 내지 않는다
    const ok = part.length === 2 * WINDOW_SEC && valid.length >= WINDOW_SEC;
    const angle = ok ? round1(mean(valid.map((r) => r[1]))) : null;
    return { minute, angle, delta: ok ? round1(angle - base) : null };
  });
  const complete = points.every((p) => p.delta != null);
  const validPct = records.length ? round1((records.filter((r) => r[3] === 1).length / records.length) * 100) : 0;
  const tilts = records.map((r) => r[4]).filter((v) => v != null);
  return {
    totalSec: records.length,
    validPct,
    points,
    meanDelta: complete ? round1(mean(points.map((p) => p.delta))) : null, // 세 값이 모두 있을 때만
    retry: !complete || validPct < RETRY_PCT,
    meanTilt: tilts.length ? round1(mean(tilts)) : null,
  };
}

// ---------------- CSV ----------------

function fields(s) {
  const m = s.summary;
  return [
    ["데이터 종류", kindLabel(s)],
    ["측정 종류", "고개 숙임"],
    ["참여자 코드", s.code],
    ["조건", s.condition],
    ["시작 시각", s.startedAt],
    ["정면 기준 머리 각도(도)", s.base],
    ...m.points.map((p) => [`${p.minute}분 고개 숙임 변화량(도)`, p.delta]),
    ["세 시점 평균 변화량(도)", m.meanDelta],
    ...m.points.map((p) => [`${p.minute}분 머리 각도(도)`, p.angle]),
    ["편안함(1~5·5가 매우 편함)", s.comfort],
    ["전체 측정 시간(초)", m.totalSec],
    ["유효 데이터 비율(%)", m.validPct],
    ["다시 측정 권장", m.retry ? "예" : "아니요"],
    ["중간에 끊김", s.interrupted ? "예" : "아니요"],
    ["잰 쪽", sideLabel(s.side)],
    ["카메라 기울기 보정", tiltLabel(s.tiltMode)],
    ["평균 카메라 기울기(도)", m.meanTilt],
    ["자세 인식 모델", s.model],
    ["카메라 해상도", s.resolution],
  ];
}

/** 측정 하나: 위쪽에 정보와 요약, 한 줄 띄우고 1초별 기록 */
export function headCsv(s) {
  return toCsv([
    ["항목", "값"],
    ...fields(s),
    [],
    ["경과 시간(초)", "머리 각도(도)", "고개 숙임 변화량(도)", "측정 가능(1/0)", "카메라 기울기(도)"],
    ...s.records,
  ]);
}

/** 여러 측정을 한 줄씩 */
export function headSummaryCsv(list) {
  if (!list.length) return toCsv([]);
  return toCsv([fields(list[0]).map(([name]) => name), ...list.map((s) => fields(s).map(([, value]) => value))]);
}
