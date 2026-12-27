// ============================================================
// fake.js — 테스트 모드용 가짜 자세 데이터
// 카메라가 없어도 앱이 끝까지 돌아가는지 확인하려고 만든 "정답을 아는" 관절 좌표다.
// 실제 측정과 똑같은 계산(angle.js)을 거치므로, 화면의 각도가 아래 정답과 맞는지 볼 수 있다.
// 이 데이터로 만든 기록에는 "테스트"라고 표시하고, 실제 기록과 다른 곳에 저장한다.
// ============================================================

import { LM } from "./angle.js";

export const FAKE_WIDTH = 1280;
export const FAKE_HEIGHT = 720;

/** 가짜 목 각도의 정답(도): 20초마다 5° → 35° → 5°를 천천히 오간다 */
export function fakeAngle(tSec) {
  return 20 + 15 * Math.sin((2 * Math.PI * tSec) / 20);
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
