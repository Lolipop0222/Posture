// ============================================================
// stats.js — 평균 오차, 독서대 각도 추천 판단, CSV 만들기
// (실험 측정의 계산은 experiment.js, 두 조건 비교는 compare.js)
// (카메라·화면과 상관없는 순수 계산만 모아 둔 파일. 테스트하기 쉽다)
// ============================================================

import { estimateBestAngle } from "./quadfit.js";

/** 유효 데이터 비율이 이 값(%)보다 낮으면 "신뢰 낮음" */
export const LOW_TRUST_PCT = 70;

/** 소수 첫째 자리까지 반올림 (null이면 null) */
export function round1(v) {
  return v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;
}

/** 검증 기록에서 평균 오차(절댓값 평균)를 구한다. 각도기 값을 넣은 기록이 없으면 null */
export function meanAbsError(verifyEntries) {
  const done = verifyEntries.filter((e) => e.manual != null && Number.isFinite(e.manual));
  if (!done.length) return null;
  return done.reduce((s, e) => s + Math.abs(e.appAngle - e.manual), 0) / done.length;
}

/** 불편함 점수(1 편함 ~ 5 매우 불편). 예전 기록은 거꾸로 된 "편안함" 점수라서 뒤집는다 */
export const discomfortOf = (r) => r.discomfort ?? (r.comfort != null ? 6 - r.comfort : null);

/**
 * 독서대 각도별 결과를 보고 추천을 정한다.
 *   추천 = 평균 목 각도가 가장 작은 각도
 *   1등과 2등의 차이가 앱의 평균 오차보다 작으면 "차이가 뚜렷하지 않음"
 * @param {Array<{standAngle:number, order:number, meanAngle:number|null, overPct:number|null,
 *                validPct:number, discomfort:number|null}>} results
 * @param {number|null} verifyError 정확도 검증에서 구한 평균 오차(도). 검증 기록이 없으면 null
 */
export function analyzeStand(results, verifyError) {
  // 평균 목 각도가 있는 측정만 순위를 매긴다 (작을수록 좋음)
  const usable = results.filter((r) => r.meanAngle != null);
  const ranked = [...usable].sort((p, q) => p.meanAngle - q.meanAngle);
  const best = ranked[0] ?? null;
  const second = ranked[1] ?? null;

  // 1등과 2등의 차이를 평균 오차와 비교한다 (화면에 보이는 값과 같게 소수 첫째 자리에서)
  const gap = best && second ? round1(second.meanAngle - best.meanAngle) : null;
  const error = round1(verifyError);
  const verdict = gap == null ? "none"
    : gap === 0 ? "unclear"              // 똑같으면 오차를 몰라도 차이가 없다
      : error == null ? "unknown"        // 정확도 검증을 아직 안 했다
        : gap < error ? "unclear" : "clear";

  // 참고: 2차 곡선으로 추정한 최적 각도
  const fit = estimateBestAngle(usable.map((r) => ({ x: r.standAngle, y: r.meanAngle })));

  // 추천한 각도가 다른 각도보다 2점 이상 더 불편했는가?
  let discomfortWarning = null;
  if (best && discomfortOf(best) != null) {
    const easier = usable
      .filter((r) => r !== best && discomfortOf(r) != null && discomfortOf(best) - discomfortOf(r) >= 2)
      .sort((p, q) => discomfortOf(p) - discomfortOf(q))[0];
    if (easier) discomfortWarning = { standAngle: easier.standAngle, discomfort: discomfortOf(easier) };
  }

  return {
    best: best ? { standAngle: best.standAngle, meanAngle: best.meanAngle, discomfort: discomfortOf(best) } : null,
    second: second ? { standAngle: second.standAngle, meanAngle: second.meanAngle } : null,
    gap,
    verifyError: error,
    verdict,
    discomfortWarning,
    lowTrust: results.filter((r) => r.validPct < LOW_TRUST_PCT).map((r) => r.standAngle),
    fit: {
      status: fit.status,
      x: fit.status === "ok" ? round1(fit.x) : null,
      y: fit.status === "ok" ? round1(fit.y) : null,
      coef: fit.coef ?? null,
    },
  };
}

// ---------------- CSV ----------------

/** 칸 하나를 CSV 규칙에 맞게 바꾼다 (쉼표·따옴표·줄바꿈이 있으면 따옴표로 감싼다) */
function cell(v) {
  if (v == null) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 2차원 배열 → CSV 글자. 맨 앞 ﻿는 엑셀에서 한글이 깨지지 않게 하는 표시(BOM) */
export function toCsv(rows) {
  return "﻿" + rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** 테스트 모드의 가짜 기록인지 표시한다 (실험 결과와 섞이지 않게 모든 CSV에 넣는다) */
export const kindLabel = (x) => (x?.test ? "테스트(가짜 데이터)" : "실제 측정");
const SIDE_LABEL = { left: "왼쪽", right: "오른쪽" };
export const sideLabel = (side) => SIDE_LABEL[side] ?? "";

const modeLabel = (s) => (s.mode === "ON" ? "알림 ON" : "알림 OFF");

const TILT_LABEL = {
  on: "사용(센서로 자동 보정)",
  off: "끔",
  none: "센서 없음(보정 안 함)",
  denied: "센서 권한 없음(보정 안 함)",
  flat: "폰이 눕혀짐(보정 안 함)",
  mixed: "일부 시간만 보정",
};
export const tiltLabel = (mode) => TILT_LABEL[mode] ?? "";

/** 1초별 기록 한 줄에서 기준 대비 값 */
const deltaOf = (angle, baseline) => (angle == null || baseline == null ? null : round1(angle - baseline));

/** 예전 방식 세션과 각도 추천 측정 하나: 위쪽에 세션 정보·요약, 한 줄 띄우고 1초별 기록 */
export function sessionCsv(s) {
  const m = s.summary;
  const baseline = m.baseline ?? null;
  const rows = [
    ["항목", "값"],
    ["데이터 종류", kindLabel(s)],
    ["참여자 코드", s.code],
    ["조건", s.condition],
    ["모드", modeLabel(s)],
    ["시작 시각", s.startedAt],
    ["기준 각도(도)", s.threshold],
    ["알림까지 걸리는 시간(초)", s.mode === "ON" ? s.holdSec : ""],
    ["계획한 측정 시간(초)", s.plannedSec],
    ["전체 측정 시간(초)", m.totalSec],
    ["유효 데이터 비율(%)", m.validPct],
    ["평균 목 각도(도)", m.meanAngle],
    ["기준 각도 이상 시간 비율(%)", m.overPct],
    ["알림 횟수", m.alertCount],
    ["기준 자세 각도(도)", baseline ?? "안 잼"],
    ["평균 기준 대비(도)", m.meanDelta],
    ["잰 쪽", sideLabel(s.side)],
    ["카메라 기울기 보정", tiltLabel(s.tiltMode)],
    ["평균 카메라 기울기(도)", m.meanTilt],
    ["자세 인식 모델", s.model ?? ""],
    ["카메라 해상도", s.resolution ?? ""],
    ["1초 대표값", s.secondStat === "median" ? "그 1초 동안 잰 값의 중앙값" : "그 1초 동안 잰 값의 평균"],
    [],
    ["경과 시간(초)", "목 각도(도)", "기준 대비(도)", "측정 가능(1/0)", "알림 표시(1/0)", "카메라 기울기(도)"],
  ];
  for (const [t, angle, valid, alert, tilt] of s.records) {
    rows.push([t, angle, deltaOf(angle, baseline), valid, alert, tilt ?? null]);
  }
  return toCsv(rows);
}

/** 정확도 검증 목록 */
export function verifyCsv(entries) {
  const rows = [[
    "번호", "시각", "앱이 잰 각도(도)", "각도기로 잰 각도(도)", "오차(앱-각도기)", "오차 절댓값",
    "카메라 기울기(도)", "잰 쪽", "데이터 종류",
  ]];
  entries.forEach((e, i) => {
    const has = e.manual != null && Number.isFinite(e.manual);
    const err = has ? round1(e.appAngle - e.manual) : "";
    rows.push([i + 1, e.time, e.appAngle, has ? e.manual : "", err, has ? Math.abs(err) : "", e.tilt ?? "", sideLabel(e.side), kindLabel(e)]);
  });
  const mae = meanAbsError(entries);
  rows.push([]);
  rows.push(["평균 오차(절댓값 평균)", mae == null ? "" : round1(mae)]);
  return toCsv(rows);
}

const VERDICT = {
  clear: "평균 오차보다 작지 않음",
  unclear: "차이가 뚜렷하지 않음",
  unknown: "판단 못 함(정확도 검증 기록 없음)",
  none: "비교할 각도 없음",
};

/** 각도 추천 결과: 독서대 각도마다 한 줄 */
export function standCsv(run, analysis) {
  const rows = [[
    "데이터 종류", "참여자 코드", "독서대 각도(도)", "측정 순서", "평균 목 각도(도)", "기준을 넘은 시간 비율(%)",
    "불편함(1~5)", "유효 데이터 비율(%)", "측정한 각도 중 추천", "1등과 2등의 차이(도)", "앱의 평균 오차(도)", "차이 판단",
    "추정 최적 각도(도·참고)",
  ]];
  for (const r of [...run.results].sort((p, q) => p.standAngle - q.standAngle)) {
    rows.push([
      kindLabel(run), run.code, r.standAngle, r.order, r.meanAngle, r.overPct,
      discomfortOf(r), r.validPct, r.standAngle === analysis.best?.standAngle ? "추천" : "",
      analysis.gap, analysis.verifyError, VERDICT[analysis.verdict],
      analysis.fit.x ?? "추정 안 함",
    ]);
  }
  return toCsv(rows);
}
