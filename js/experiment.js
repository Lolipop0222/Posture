// ============================================================
// experiment.js — 비교 실험(알림 없음/있음, 평평/독서대)의 계산
// 카메라·화면과 상관없는 계산만 모아 둔 파일 (보고서에서 설명할 부분)
// ============================================================
//
// [숙임 기준]
//   사람마다 몸 구조가 달라서 똑바로 앉아도 목 각도가 다르다. 그래서 모두에게 같은 각도를 쓰지 않고
//     숙임 기준 = 그 사람의 바른 자세 각도 + 추가 각도(기본 15°)
//   로 정한다. 같은 참여자의 모든 측정에는 처음 정한 기준을 그대로 쓴다.
//
// [숙임 횟수]
//   기준을 넘은 상태가 5초를 넘겨 이어지면 "숙임 1회"로 센다. (잠깐 숙인 것은 세지 않는다)
//   자세가 기준 이하로 돌아온 뒤 다시 5초 넘게 숙이면 또 1회.
//   알림이 없는 측정에서도 똑같이 센다 → 그래야 두 조건을 비교할 수 있다.
//
// [알림]
//   알림 있음에서는 숙임 1회가 되는 순간 소리와 화면으로 알린다.
//   너무 자주 울리지 않도록, 마지막으로 울린 뒤 15초가 지나야 다시 울린다.
//     - 계속 숙이고 있으면 15초마다 다시 울린다
//     - 고쳤다가 금방 다시 숙였으면 15초가 찰 때까지 기다렸다가 울린다
//
// [고치기까지 걸린 시간]
//   알림이 처음 뜬 순간부터 각도가 기준 이하로 돌아온 순간까지의 시간.
//   끝까지 못 고쳤거나, 도중에 측정 불가가 되어 언제 고쳤는지 모르는 경우는 평균에서 뺀다.

import { round1, toCsv, kindLabel, sideLabel, tiltLabel } from "./stats.js";

export const HOLD_SEC = 5;           // 기준을 이만큼 넘게 넘어야 숙임 1회
export const GAP_SEC = 15;           // 다시 울리기까지 최소 간격
export const DEFAULT_EXTRA_DEG = 15; // 바른 자세보다 이만큼 더 숙이면 "숙임"
export const RETRY_PCT = 70;         // 유효 데이터가 이보다 적으면 "다시 측정 권장"
const MAX_BLANK_MS = 2000;           // 이보다 오래 새 값이 없으면(화면이 꺼졌을 때 등) 이어진 것으로 보지 않는다

/** 숙임 기준 = 바른 자세 각도 + 추가 각도 */
export function slouchThreshold(upright, extra = DEFAULT_EXTRA_DEG) {
  return round1(upright + extra);
}

/** 숙임을 세고 알림을 판단한다. 시각은 모두 실제 시각(ms)이라 프레임 수와 상관없다 */
export class SlouchTracker {
  constructor(threshold, alertOn) {
    this.threshold = threshold;
    this.alertOn = alertOn;
    this.lastTime = null;   // 마지막으로 값을 받은 시각
    this.overSince = null;  // 기준을 넘기 시작한 시각
    this.counted = false;   // 이번 숙임을 이미 셌는가
    this.alertSince = null; // 이번 숙임에서 알림이 처음 뜬 시각 (null이면 알림 없음)
    this.lastRing = null;   // 마지막으로 울린 시각
    this.slouchCount = 0;   // 기준을 5초 넘게 넘은 횟수
    this.alertCount = 0;    // 알림이 뜬 횟수
    this.ringCount = 0;     // 소리가 울린 횟수 (계속 숙이면 다시 울리므로 알림 횟수보다 많을 수 있다)
    this.fixSeconds = [];   // 알림 뒤 고치기까지 걸린 시간들(초)
  }
  /** 이번 숙임을 끝낸다 */
  endSlouch() {
    this.overSince = null;
    this.counted = false;
    this.alertSince = null;
  }
  /**
   * @param {number} now 지금 시각(ms)
   * @param {number|null} angle 최근 1초 평균 목 각도 (측정 불가면 null)
   * @returns {{showing:boolean, ring:boolean}} 알림을 보여 줄지, 지금 소리를 낼지
   */
  update(now, angle) {
    if (this.lastTime != null && now - this.lastTime > MAX_BLANK_MS) this.endSlouch();
    this.lastTime = now;

    if (angle == null) {
      this.endSlouch(); // 어떤 자세인지 모르므로 숙임도, 고친 것도 아닌 것으로 본다
      return { showing: false, ring: false };
    }
    if (angle <= this.threshold) {
      if (this.alertSince != null) this.fixSeconds.push((now - this.alertSince) / 1000);
      this.endSlouch();
      return { showing: false, ring: false };
    }

    // 여기부터는 기준을 넘은 상태
    if (this.overSince == null) this.overSince = now;
    if (!this.counted && now - this.overSince > HOLD_SEC * 1000) {
      this.counted = true;
      this.slouchCount += 1;
    }
    const gapOk = this.lastRing == null || now - this.lastRing >= GAP_SEC * 1000;
    const ring = this.alertOn && this.counted && gapOk;
    if (ring) {
      this.lastRing = now;
      this.ringCount += 1;
      if (this.alertSince == null) {
        this.alertSince = now;
        this.alertCount += 1;
      }
    }
    return { showing: this.alertSince != null, ring };
  }
  /** 지금까지 센 결과 */
  stats() {
    return {
      slouchCount: this.slouchCount,
      alertCount: this.alertCount,
      ringCount: this.ringCount,
      fixSeconds: this.fixSeconds.map(round1),
    };
  }
}

const mean = (list) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : null);

/**
 * 1초별 기록과 숙임 결과로 요약을 만든다.
 * @param {Array<[t:number, angle:number|null, valid:0|1, over:0|1, alert:0|1, tilt:number|null]>} records
 * @param {{slouchCount:number, alertCount:number, ringCount:number, fixSeconds:number[]}} stats
 */
export function summarizeExperiment(records, stats) {
  const valid = records.filter((r) => r[2] === 1);
  const overSec = valid.filter((r) => r[3] === 1).length;
  const tilts = records.map((r) => r[5]).filter((v) => v != null);
  const validPct = records.length ? (valid.length / records.length) * 100 : 0;
  return {
    totalSec: records.length,
    validPct: round1(validPct),
    retry: validPct < RETRY_PCT,                                       // 다시 측정 권장
    meanAngle: round1(mean(valid.map((r) => r[1]))),                   // 측정 가능했던 초들의 평균
    overPct: valid.length ? round1((overSec / valid.length) * 100) : null, // 측정 불가였던 초는 분모에서도 뺀다
    slouchCount: stats.slouchCount,
    alertCount: stats.alertCount,
    ringCount: stats.ringCount,
    fixedCount: stats.fixSeconds.length,
    meanFixSec: round1(mean(stats.fixSeconds)),
    meanTilt: round1(mean(tilts)),
  };
}

/** 같은 참여자의 다음 측정 번호 */
export function nextRound(sessions, code) {
  const rounds = sessions.filter((s) => s.kind === "exp" && s.code === code).map((s) => s.round);
  return rounds.length ? Math.max(...rounds) + 1 : 1;
}

/** 책 놓는 방법: 독서대 각도가 없으면 평평 */
export const bookLabel = (s) => (s.standAngle == null ? "평평" : `독서대 ${s.standAngle}°`);
export const alertLabel = (s) => (s.alertOn ? "알림 있음" : "알림 없음");

// ---------------- CSV ----------------

/** 요약 항목 [이름, 값]. 측정 하나짜리 파일과 여러 측정 요약 파일이 같은 목록을 쓴다 */
function fields(s) {
  const m = s.summary;
  return [
    ["데이터 종류", kindLabel(s)],
    ["측정 종류", s.kind === "stand" ? "각도 추천" : "실험 측정"],
    ["참여자 코드", s.code],
    ["책 놓는 방법", s.standAngle == null ? "평평" : "독서대"],
    ["독서대 각도(도)", s.standAngle],
    ["알림", s.alertOn ? "있음" : "없음"],
    ["몇 번째 측정", s.round],
    ["시작 시각", s.startedAt],
    ["바른 자세 각도(도)", s.upright],
    ["추가 각도(도)", s.extra],
    ["숙임 기준(도)", s.threshold],
    ["계획한 시간(초)", s.plannedSec],
    ["전체 측정 시간(초)", m.totalSec],
    ["유효 데이터 비율(%)", m.validPct],
    ["다시 측정 권장", m.retry ? "예" : "아니요"],
    ["평균 목 각도(도)", m.meanAngle],
    ["기준을 넘은 시간 비율(%)", m.overPct],
    ["기준을 5초 넘게 넘은 횟수", m.slouchCount],
    ["알림 횟수", s.alertOn ? m.alertCount : null],
    ["소리가 울린 횟수", s.alertOn ? m.ringCount : null],
    ["알림 뒤 고친 횟수", s.alertOn ? m.fixedCount : null],
    ["알림 뒤 고치기까지 평균 시간(초)", m.meanFixSec],
    ["목·어깨 불편함(1~5)", s.discomfort],
    ["중간에 끊김", s.interrupted ? "예" : "아니요"],
    ["잰 쪽", sideLabel(s.side)],
    ["카메라 기울기 보정", tiltLabel(s.tiltMode)],
    ["평균 카메라 기울기(도)", m.meanTilt],
    ["자세 인식 모델", s.model],
    ["카메라 해상도", s.resolution],
  ];
}

/** 측정 하나: 위쪽에 정보와 요약, 한 줄 띄우고 1초별 기록 */
export function experimentCsv(s) {
  return toCsv([
    ["항목", "값"],
    ...fields(s),
    [],
    ["경과 시간(초)", "목 각도(도)", "측정 가능(1/0)", "기준 초과(1/0)", "알림(1/0)", "카메라 기울기(도)"],
    ...s.records,
  ]);
}

/** 여러 측정의 요약을 한 줄씩 */
export function experimentSummaryCsv(sessions) {
  if (!sessions.length) return toCsv([]);
  return toCsv([fields(sessions[0]).map(([name]) => name), ...sessions.map((s) => fields(s).map(([, value]) => value))]);
}

/** 모든 측정의 1초별 기록을 한 표로 이어 붙인다 (엑셀 피벗 표나 그래프용) */
export function allSecondsCsv(sessions) {
  const rows = [[
    "데이터 종류", "측정 종류", "참여자 코드", "책 놓는 방법", "알림", "몇 번째 측정", "시작 시각", "숙임 기준(도)",
    "경과 시간(초)", "목 각도(도)", "측정 가능(1/0)", "기준 초과(1/0)", "알림(1/0)", "카메라 기울기(도)",
  ]];
  for (const s of sessions) {
    const info = [
      kindLabel(s), s.kind === "stand" ? "각도 추천" : "실험 측정", s.code, bookLabel(s), s.alertOn ? "있음" : "없음",
      s.round, s.startedAt, s.threshold,
    ];
    for (const r of s.records) rows.push([...info, ...r]);
  }
  return toCsv(rows);
}
