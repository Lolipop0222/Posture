// ============================================================
// compare.js — 두 조건(알림 없음/있음, 평평/독서대)의 비교 (보고서에서 설명할 부분)
// ============================================================
//
// [비교 방법]
//   1. 짝 맞추기: 한 번에 한 가지만 다른 측정끼리 비교한다.
//        알림을 비교할 때는 책 놓는 방법이 같은 측정끼리, 책을 비교할 때는 알림이 같은 측정끼리.
//        (평평+알림 없음과 독서대+알림 있음을 비교하면, 무엇 때문에 달라졌는지 알 수 없다)
//   2. 참여자마다: 조건별로 측정값을 평균하고, 차이 = 뒤 조건 − 앞 조건 을 구한다.
//        차이가 음수면 "알림 있음"(또는 "독서대")에서 줄어든 것이다.
//   3. 전체: 참여자들의 값을 평균한다. 측정을 많이 한 사람도 한 명으로만 센다.
//
// [빼는 측정]
//   유효 데이터가 70% 미만이거나, 계획한 시간의 절반도 못 잰 측정은 비교에서 뺀다.

import { round1, toCsv, kindLabel } from "./stats.js";

/** 무엇을 비교하는가. side: 앞 조건이면 "a", 뒤 조건이면 "b". group: 이것이 같은 측정끼리만 짝을 짓는다 */
export const COMPARISONS = {
  alert: {
    name: "알림 없음 / 있음",
    a: "알림 없음",
    b: "알림 있음",
    side: (s) => (s.alertOn ? "b" : "a"),
    group: (s) => (s.standAngle == null ? "평평" : `독서대 ${s.standAngle}°`),
    noPair: "책 놓는 방법이 같은 짝이 없어요",
  },
  book: {
    name: "평평 / 독서대",
    a: "평평",
    b: "독서대",
    side: (s) => (s.standAngle == null ? "a" : "b"),
    group: (s) => (s.alertOn ? "알림 있음" : "알림 없음"),
    noPair: "알림 조건이 같은 짝이 없어요",
  },
};

/** 비교할 값. 모두 작을수록 좋다. usesThreshold: 숙임 기준에 따라 달라지는 값인가 */
export const METRICS = {
  meanAngle: { name: "평균 목 각도", unit: "°", get: (s) => s.summary.meanAngle },
  overPct: { name: "기준을 넘은 시간", unit: "%", usesThreshold: true, get: (s) => s.summary.overPct },
  // 측정 시간이 조금씩 달라도 비교할 수 있게 "잰 시간 10분당 횟수"로 바꾼다
  slouch: {
    name: "10분당 숙인 횟수",
    unit: "회",
    usesThreshold: true,
    get: (s) => {
      const minutes = (s.summary.totalSec * s.summary.validPct) / 100 / 60;
      return minutes > 0 ? (s.summary.slouchCount / minutes) * 10 : null;
    },
  },
  discomfort: { name: "목·어깨 불편함", unit: "점", get: (s) => s.discomfort },
};

const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;

/** 비교에 쓸 수 있는 측정인가 */
export function usable(s) {
  return s.summary.meanAngle != null && !s.summary.retry && s.summary.totalSec * 2 >= s.plannedSec;
}

/**
 * 참여자별로 두 조건을 비교한다.
 * @param {Array} sessions 저장된 기록 (실험 측정만 골라 쓴다)
 * @param {"alert"|"book"} by
 * @param {keyof METRICS} metric
 */
export function compareConditions(sessions, by, metric) {
  const how = COMPARISONS[by];
  const what = METRICS[metric];
  const all = sessions.filter((s) => s.kind === "exp");
  const good = all.filter((s) => usable(s) && what.get(s) != null);
  const rows = [];
  const missing = [];
  for (const code of [...new Set(all.map((s) => s.code))].sort()) {
    const mine = good.filter((s) => s.code === code);
    // 짝을 짓는 조건(책 또는 알림)마다 a, b 값을 모은다
    const groups = new Map();
    for (const s of mine) {
      const key = how.group(s);
      if (!groups.has(key)) groups.set(key, { a: [], b: [], used: [] });
      groups.get(key)[how.side(s)].push(what.get(s));
      groups.get(key).used.push(s);
    }
    const pairs = [...groups.values()].filter((g) => g.a.length && g.b.length);
    if (!pairs.length) {
      const has = (side) => mine.some((s) => how.side(s) === side);
      const reason = !mine.length ? "비교에 쓸 수 있는 측정이 없어요"
        : !has("a") ? `'${how.a}' 측정이 없어요`
          : !has("b") ? `'${how.b}' 측정이 없어요`
            : how.noPair;
      missing.push({ code, reason });
      continue;
    }
    const a = round1(mean(pairs.map((g) => mean(g.a))));
    const b = round1(mean(pairs.map((g) => mean(g.b))));
    const thresholds = new Set(pairs.flatMap((g) => g.used.map((s) => s.threshold)));
    rows.push({ code, a, b, diff: round1(b - a), mixedThreshold: !!what.usesThreshold && thresholds.size > 1 });
  }
  const avg = (key) => round1(mean(rows.map((r) => r[key])));
  // 전체 차이는 표에 보이는 두 평균을 뺀 값 (따로 반올림하면 표에서 0.1씩 안 맞아 보인다)
  const total = rows.length ? { a: avg("a"), b: avg("b") } : null;
  return {
    rows,
    mean: total && { ...total, diff: round1(total.b - total.a) },
    lower: rows.filter((r) => r.diff < 0).length,  // 뒤 조건에서 줄어든 사람 수
    higher: rows.filter((r) => r.diff > 0).length, // 늘어난 사람 수
    missing,
    excluded: all.filter((s) => !usable(s)).length,
  };
}

/** 비교 표 CSV: 모든 값(평균 목 각도, 넘은 시간 …)을 한 파일에 */
export function comparisonCsv(sessions, by, test = false) {
  const how = COMPARISONS[by];
  const rows = [["데이터 종류", "비교한 값", "단위", "참여자 코드", how.a, how.b, `차이(${how.b} − ${how.a})`]];
  for (const [key, what] of Object.entries(METRICS)) {
    const result = compareConditions(sessions, by, key);
    const push = (name, r) => rows.push([kindLabel({ test }), what.name, what.unit, name, r.a, r.b, r.diff]);
    for (const r of result.rows) push(r.code, r);
    if (result.mean) push(`전체 평균(${result.rows.length}명)`, result.mean);
  }
  return toCsv(rows);
}
