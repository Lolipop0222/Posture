// ============================================================
// fake.js — 테스트 모드용 가짜 자세 데이터
// 카메라가 없어도 앱이 끝까지 돌아가는지 확인하려고 만든 "정답을 아는" 관절 좌표다.
// 실제 측정과 똑같은 계산(angle.js)을 거치므로, 화면의 각도가 아래 정답과 맞는지 볼 수 있다.
// 이 데이터로 만든 기록에는 "테스트"라고 표시하고, 실제 기록과 다른 곳에 저장한다.
// ============================================================

import { LM } from "./angle.js";
import { HEAD_POINTS } from "./head.js";
import { slouchThreshold, summarizeExperiment } from "./experiment.js";

export const FAKE_WIDTH = 1280;
export const FAKE_HEIGHT = 720;

/** 가짜 목 각도의 정답(도): 20초마다 5° → 35° → 5°를 천천히 오간다 */
export function fakeAngle(tSec) {
  return 20 + 15 * Math.sin((2 * Math.PI * tSec) / 20);
}

/** 가짜 머리 각도의 정답(도): 100초마다 5° → 25° → 5°. 정면을 볼 때(기준 재기)는 계속 −10° */
export const FAKE_HEAD_FRONT = -10;
export function fakeHeadAngle(tSec) {
  return 15 + 10 * Math.sin((2 * Math.PI * tSec) / 100);
}

/** "바른 자세 재기" 화면에서 쓰는 가짜 각도: 똑바로 앉은 것처럼 계속 5° */
export const FAKE_UPRIGHT = 5;

/** 40초마다 2초씩(36~38초) 귀가 가려진 것처럼 만든다 → "측정 불가" 확인용 */
export function fakeHidden(tSec) {
  const s = tSec % 40;
  return s >= 36 && s < 38;
}

/**
 * 가짜 랜드마크 33개. 귀를 어깨에서 fakeAngle(t)만큼 기울어진 방향에 놓는다.
 * 오른쪽은 좌표를 조금 다르게 하고 visibility를 출렁이게 해서,
 * 측정 중에 잰 쪽이 바뀌면 각도가 튀어 바로 드러나게 했다.
 */
export function fakeLandmarks(tSec, width = FAKE_WIDTH, height = FAKE_HEIGHT, upright = false) {
  const list = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0 }));
  const r = ((upright ? FAKE_UPRIGHT : fakeAngle(tSec)) * Math.PI) / 180;
  const neck = height * 0.3; // 어깨~귀 거리 (픽셀)
  const shoulder = { x: width * 0.45, y: height * 0.75 };
  const ear = { x: shoulder.x + neck * Math.sin(r), y: shoulder.y - neck * Math.cos(r) };
  const put = (index, p, visibility) => {
    list[index] = { x: p.x / width, y: p.y / height, z: 0, visibility }; // MediaPipe처럼 0~1 비율로
  };
  const hidden = !upright && fakeHidden(tSec);
  const leftVis = hidden ? 0.2 : 0.94;
  const rightVis = hidden ? 0.2 : 0.9 + 0.06 * Math.sin((2 * Math.PI * tSec) / 7);
  put(LM.LEFT_EAR, ear, leftVis);
  put(LM.LEFT_SHOULDER, shoulder, 0.94);
  put(LM.RIGHT_EAR, { x: ear.x + 40, y: ear.y }, rightVis);
  put(LM.RIGHT_SHOULDER, { x: shoulder.x - 20, y: shoulder.y }, 0.9 + 0.06 * Math.sin((2 * Math.PI * tSec) / 7));
  // 눈: 귀에서 머리 각도만큼 아래로 기울어진 방향 (오른쪽을 보고 있다)
  const h = ((upright ? FAKE_HEAD_FRONT : fakeHeadAngle(tSec)) * Math.PI) / 180;
  const face = height * 0.1; // 귀~눈 거리 (픽셀)
  const eye = { x: ear.x + face * Math.cos(h), y: ear.y + face * Math.sin(h) };
  put(HEAD_POINTS.left[1], eye, 0.94);
  put(HEAD_POINTS.right[1], { x: eye.x + 40, y: eye.y + 15 }, 0.9);
  return list;
}

/** 가짜 장면(옆모습 막대 그림)을 그린다 */
export function drawFakeScene(ctx, landmarks, width, height) {
  const at = (i) => ({ x: landmarks[i].x * width, y: landmarks[i].y * height });
  const ear = at(LM.LEFT_EAR);
  const shoulder = at(LM.LEFT_SHOULDER);
  ctx.fillStyle = "#2b3440";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = ctx.fillStyle = "#7f8c9b";
  ctx.lineCap = "round";
  ctx.lineWidth = height * 0.16; // 몸통
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y + height * 0.06);
  ctx.lineTo(shoulder.x - width * 0.02, height * 1.1);
  ctx.stroke();
  ctx.lineWidth = height * 0.07; // 목
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(ear.x, ear.y);
  ctx.stroke();
  ctx.beginPath(); // 머리
  ctx.arc(ear.x + height * 0.03, ear.y - height * 0.02, height * 0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineCap = "butt";
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${Math.round(height * 0.05)}px system-ui, sans-serif`;
  ctx.fillText("테스트 (가짜 데이터)", width * 0.62, height * 0.95);
}

/**
 * 비교 화면을 미리 볼 수 있게 만든 예시 기록 (참여자 4명 × 알림 없음/있음, 1분씩).
 * 숫자는 지어낸 것이다. 테스트 모드에서만 넣을 수 있고 "테스트"로 표시된다.
 */
export function exampleSessions() {
  // [코드, 바른 자세, 알림 없음의 평균, 알림 있음의 평균, 불편함 없음/있음]
  const people = [["A", 8, 27, 19, 4, 2], ["B", 11, 31, 24, 3, 3], ["C", 6, 18, 20, 2, 2], ["D", 9, 29, 21, 4, 3]];
  return people.flatMap(([code, upright, off, on, dOff, dOn], i) =>
    [false, true].map((alertOn) => {
      const threshold = slouchThreshold(upright);
      const center = alertOn ? on : off;
      const records = Array.from({ length: 60 }, (_, k) => {
        const angle = Math.round((center + 6 * Math.sin((2 * Math.PI * k) / 30)) * 10) / 10;
        return [k + 1, angle, 1, angle > threshold ? 1 : 0, 0, null];
      });
      const slouchCount = center > threshold ? 2 : 1;
      const stats = { slouchCount, alertCount: alertOn ? slouchCount : 0, ringCount: alertOn ? slouchCount : 0, fixSeconds: alertOn ? [3, 4].slice(0, slouchCount) : [] };
      return {
        id: `example-${code}-${alertOn ? "on" : "off"}`, test: true, kind: "exp", code, standAngle: null, alertOn,
        round: alertOn === (i % 2 === 0) ? 2 : 1, startedAt: "2026-01-01 00:00:00", plannedSec: 60,
        upright, extra: threshold - upright, threshold, side: "left", tiltMode: "off", model: "가짜 데이터(예시)", resolution: "",
        stats, summary: summarizeExperiment(records, stats), discomfort: alertOn ? dOn : dOff, records,
      };
    }),
  );
}
