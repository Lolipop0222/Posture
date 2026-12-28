// ============================================================
// 테스트 모음 — 답을 이미 아는 값으로 계산 함수가 맞는지 확인한다.
// 실행: (1) 컴퓨터에 Node.js가 있으면  node tests/run-tests.mjs
//       (2) 브라우저에서 tests/tests.html 열기
// ============================================================

import {
  neckAngleDeg, measureNeck, pickSide, MovingAverage, upFromTilt, sideViewRatio, median, SideLock, LM,
} from "../js/angle.js";
import { tiltFromGravity } from "../js/tilt.js";
import { fitQuadratic, quadraticMinimum, estimateBestAngle, evalQuadratic } from "../js/quadfit.js";
import {
  analyzeStand, discomfortOf, meanAbsError, toCsv, sessionCsv, standCsv,
  verifyCsv,
} from "../js/stats.js";
import {
  SlouchTracker, slouchThreshold, summarizeExperiment, nextRound, experimentCsv, experimentSummaryCsv, allSecondsCsv,
} from "../js/experiment.js";
import { compareConditions, comparisonCsv } from "../js/compare.js";
import {
  headAngleDeg, measureHead, summarizeHead, headCsv, headSummaryCsv, HEAD_POINTS, HEAD_SEC,
} from "../js/head.js";
import { fakeHeadAngle, FAKE_HEAD_FRONT, fakeAngle, fakeHidden, fakeLandmarks, exampleSessions, FAKE_WIDTH, FAKE_HEIGHT } from "../js/fake.js";

/** 두 수가 거의 같은지 (컴퓨터 계산의 아주 작은 오차는 봐준다) */
function near(actual, expected, tolerance = 1e-6, what = "값") {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${what}: ${expected}이어야 하는데 ${actual}이 나왔어요`);
  }
}
function same(actual, expected, what = "값") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${what}: ${JSON.stringify(expected)}이어야 하는데 ${JSON.stringify(actual)}이 나왔어요`);
  }
}

/** 랜드마크 33개를 만든다. 지정한 번호만 값을 넣고 나머지는 안 보이는 것으로 둔다 */
function landmarks(spec) {
  const list = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
  for (const [index, value] of Object.entries(spec)) list[index] = value;
  return list;
}

/** 비교 시험용 측정 하나 (10분, 유효 100%) */
function exp(code, alertOn, meanAngle, extra = {}) {
  return {
    kind: "exp", code, alertOn, standAngle: null, threshold: 23, plannedSec: 600, discomfort: 3,
    summary: { totalSec: 600, validPct: 100, retry: false, meanAngle, overPct: 10, slouchCount: 1 },
    ...extra,
  };
}

/** 고개 숙임 시험용 1초별 기록. angleAt(t)가 null이면 측정 불가인 초 */
function headRecords(seconds, base, angleAt) {
  return Array.from({ length: seconds }, (_, i) => {
    const angle = angleAt(i + 1);
    return [i + 1, angle, angle == null ? null : angle - base, angle == null ? 0 : 1, null];
  });
}

/** from초부터 to초까지 0.1초마다 같은 각도를 넣는다 → 울린 횟수, 알림이 보인 적이 있는지 */
function run(tracker, from, to, angle) {
  let rings = 0;
  let showed = false;
  for (let i = Math.round(from * 10); i <= Math.round(to * 10); i++) {
    const r = tracker.update(i * 100, angle);
    if (r.ring) rings += 1;
    if (r.showing) showed = true;
  }
  return { rings, showed };
}

export const cases = [
  // ---------- 목 각도 ----------
  ["목 각도: 귀가 어깨 바로 위면 0°", () => {
    near(neckAngleDeg({ x: 100, y: 50 }, { x: 100, y: 150 }), 0);
  }],
  ["목 각도: 귀가 오른쪽 위 45° 방향이면 45°", () => {
    near(neckAngleDeg({ x: 200, y: 50 }, { x: 100, y: 150 }), 45);
  }],
  ["목 각도: 왼쪽을 보고 앉아도(귀가 왼쪽 위 45°) 45°", () => {
    near(neckAngleDeg({ x: 0, y: 50 }, { x: 100, y: 150 }), 45);
  }],
  ["목 각도: 가로 1, 세로 √3 이면 30°", () => {
    near(neckAngleDeg({ x: 101, y: 150 - Math.sqrt(3) }, { x: 100, y: 150 }), 30);
  }],
  ["목 각도: 귀가 어깨와 같은 높이면 90°", () => {
    near(neckAngleDeg({ x: 200, y: 150 }, { x: 100, y: 150 }), 90);
  }],
  ["목 각도: 귀가 어깨보다 아래 45°면 135° (y축이 아래로 커지는 것 확인)", () => {
    near(neckAngleDeg({ x: 200, y: 250 }, { x: 100, y: 150 }), 135);
  }],
  ["프레임 측정: 0~1 비율 좌표를 픽셀로 바꿔서 계산한다 (640×480 화면)", () => {
    // 가로 0.1 × 640 = 64픽셀, 세로 (64/480) × 480 = 64픽셀 → 45°
    const lm = landmarks({
      7: { x: 0.6, y: 0.5 - 64 / 480, visibility: 0.9 },
      11: { x: 0.5, y: 0.5, visibility: 0.9 },
    });
    const m = measureNeck(lm, 640, 480);
    same(m.ok, true, "측정 가능");
    near(m.angle, 45, 1e-6, "각도");
    same(m.side, "left", "고른 쪽");
  }],
  ["프레임 측정: 화면 비율이 달라도(가로 1280×720, 세로 720×1280) 실제 45°는 45°, 30°는 30°", () => {
    for (const [w, h] of [[1280, 720], [720, 1280], [640, 480], [500, 500]]) {
      for (const deg of [30, 45]) {
        const a = (deg * Math.PI) / 180;
        const shoulder = { x: w / 2, y: h * 0.7 }; // 픽셀로 먼저 놓고
        const ear = { x: shoulder.x + 150 * Math.sin(a), y: shoulder.y - 150 * Math.cos(a) };
        const lm = landmarks({ // 0~1 비율로 바꿔서 넣는다
          7: { x: ear.x / w, y: ear.y / h, visibility: 0.9 },
          11: { x: shoulder.x / w, y: shoulder.y / h, visibility: 0.9 },
        });
        near(measureNeck(lm, w, h).angle, deg, 1e-6, `${w}×${h}의 ${deg}°`);
      }
    }
  }],
  ["재는 쪽 고정: 처음 10프레임으로 정하고, 그 뒤 반대쪽이 더 잘 보여도 바뀌지 않는다", () => {
    const frame = (left, right) => landmarks({
      7: { x: 0.55, y: 0.3, visibility: left }, 11: { x: 0.5, y: 0.6, visibility: left },
      8: { x: 0.6, y: 0.3, visibility: right }, 12: { x: 0.5, y: 0.6, visibility: right },
    });
    const lock = new SideLock();
    same(lock.update(null), null, "사람이 없을 때");
    for (let i = 0; i < 10; i++) lock.update(frame(0.9, 0.88));
    same([lock.side, lock.locked], ["left", true], "고정");
    const before = measureNeck(frame(0.9, 0.88), 1280, 720, null, lock.update(frame(0.9, 0.88)));
    const after = measureNeck(frame(0.88, 0.99), 1280, 720, null, lock.update(frame(0.88, 0.99)));
    same(after.side, "left", "반대쪽이 더 잘 보여도");
    near(after.angle, before.angle, 1e-9, "각도가 튀지 않음");
  }],
  ["재는 쪽 고정: 한 프레임만 반대쪽이 잘 보여도 합계로 정한다, 안 보이는 프레임은 세지 않는다", () => {
    const frame = (left, right) => landmarks({
      7: { x: 0.5, y: 0.3, visibility: left }, 11: { x: 0.5, y: 0.6, visibility: left },
      8: { x: 0.5, y: 0.3, visibility: right }, 12: { x: 0.5, y: 0.6, visibility: right },
    });
    const lock = new SideLock();
    for (let i = 0; i < 20; i++) lock.update(frame(0.3, 0.2));
    same(lock.locked, false, "안 보이는 동안에는 고정하지 않음");
    lock.update(frame(0.95, 0.9));
    for (let i = 0; i < 9; i++) lock.update(frame(0.6, 0.9));
    same([lock.side, lock.locked], ["right", true], "합계가 큰 쪽");
    lock.flip();
    same(lock.side, "left", "직접 바꾸기");
    lock.reset();
    same([lock.side, lock.locked], [null, false], "다시 정하기");
  }],
  ["재는 쪽 고정: 고정한 쪽이 안 보이면 측정 불가 (반대쪽으로 몰래 바꾸지 않는다)", () => {
    const lm = landmarks({
      7: { x: 0.5, y: 0.3, visibility: 0.2 }, 11: { x: 0.5, y: 0.6, visibility: 0.9 },
      8: { x: 0.5, y: 0.3, visibility: 0.9 }, 12: { x: 0.5, y: 0.6, visibility: 0.9 },
    });
    const m = measureNeck(lm, 640, 480, null, "left");
    same([m.ok, m.otherOk], [false, true]);
  }],
  ["프레임 측정: 더 잘 보이는 쪽(오른쪽)을 고른다", () => {
    const lm = landmarks({
      7: { x: 0.1, y: 0.1, visibility: 0.2 },
      11: { x: 0.1, y: 0.4, visibility: 0.3 },
      8: { x: 0.5, y: 0.2, visibility: 0.95 },
      12: { x: 0.5, y: 0.6, visibility: 0.9 },
    });
    same(pickSide(lm).side, "right", "고른 쪽");
    near(measureNeck(lm, 640, 480).angle, 0, 1e-6, "각도");
  }],
  ["프레임 측정: 귀 visibility가 0.5 미만이면 측정 불가", () => {
    const lm = landmarks({
      7: { x: 0.6, y: 0.3, visibility: 0.49 },
      11: { x: 0.5, y: 0.5, visibility: 0.99 },
    });
    same(measureNeck(lm, 640, 480).ok, false);
  }],
  ["프레임 측정: 어깨 visibility가 0.5 미만이면 측정 불가", () => {
    const lm = landmarks({
      7: { x: 0.6, y: 0.3, visibility: 0.99 },
      11: { x: 0.5, y: 0.5, visibility: 0.3 },
    });
    same(measureNeck(lm, 640, 480).ok, false);
  }],
  ["프레임 측정: 사람이 없으면 측정 불가", () => {
    same(measureNeck(null, 640, 480).ok, false);
  }],
  ["이동평균: 최근 1초 값만 평균한다", () => {
    const avg = new MovingAverage(1000);
    same(avg.value(0), null, "처음");
    avg.add(0, 10);
    avg.add(500, 20);
    near(avg.value(500), 15, 1e-9, "두 값 평균");
    avg.add(1200, 40); // 0ms의 값(10)은 1초가 지나 빠진다
    near(avg.value(1200), 30, 1e-9, "오래된 값 제외");
    same(avg.value(5000), null, "모두 오래됨");
  }],

  // ---------- 2차 곡선 ----------
  ["2차 곡선: 30°→25, 45°→15, 60°→25 이면 최저점은 45°", () => {
    const best = estimateBestAngle([{ x: 30, y: 25 }, { x: 45, y: 15 }, { x: 60, y: 25 }]);
    same(best.status, "ok", "상태");
    near(best.x, 45, 1e-6, "최저점 위치");
    near(best.y, 15, 1e-6, "최저점 높이");
  }],
  ["2차 곡선: y = 2x² − 3x + 1 위의 점을 주면 계수 2, −3, 1을 찾는다", () => {
    const f = (x) => 2 * x * x - 3 * x + 1;
    const coef = fitQuadratic([-1, 0, 1, 2, 5].map((x) => ({ x, y: f(x) })));
    near(coef.a, 2, 1e-8, "a");
    near(coef.b, -3, 1e-8, "b");
    near(coef.c, 1, 1e-8, "c");
    near(quadraticMinimum(coef).x, 0.75, 1e-8, "꼭짓점");
  }],
  ["2차 곡선: 점이 곡선에서 조금씩 벗어나도(4개) 최저점 근처를 찾는다", () => {
    // y = 0.04(x−50)² + 12 에 ±0.5의 흔들림
    const pts = [[30, 28.5], [40, 15.5], [50, 12.5], [60, 15.5]].map(([x, y]) => ({ x, y }));
    const best = estimateBestAngle(pts);
    same(best.status, "ok", "상태");
    near(best.x, 50, 2, "최저점 위치");
    // 최소제곱: 곡선이 점들의 한가운데를 지나므로 오차의 합이 0에 가깝다
    const sum = pts.reduce((s, p) => s + (p.y - evalQuadratic(best.coef, p.x)), 0);
    near(sum, 0, 1e-6, "오차의 합");
  }],
  ["2차 곡선: 최저점이 측정 범위보다 아래면 추정하지 않고 '더 낮은 각도'", () => {
    same(estimateBestAngle([{ x: 30, y: 10 }, { x: 45, y: 15 }, { x: 60, y: 25 }]).status, "below-range");
  }],
  ["2차 곡선: 최저점이 측정 범위보다 위면 추정하지 않고 '더 높은 각도'", () => {
    same(estimateBestAngle([{ x: 30, y: 25 }, { x: 45, y: 15 }, { x: 60, y: 10 }]).status, "above-range");
  }],
  ["2차 곡선: ∩ 모양이면 최저점이 없다 → 더 낮은 쪽 끝 방향을 안내", () => {
    same(quadraticMinimum({ a: -1, b: 0, c: 0 }), null, "최저점");
    same(estimateBestAngle([{ x: 30, y: 10 }, { x: 45, y: 20 }, { x: 60, y: 15 }]).status, "below-range");
    same(estimateBestAngle([{ x: 30, y: 15 }, { x: 45, y: 20 }, { x: 60, y: 10 }]).status, "above-range");
  }],
  ["2차 곡선: 점이 3개보다 적으면 맞추지 않는다", () => {
    same(fitQuadratic([{ x: 30, y: 10 }, { x: 45, y: 20 }]), null);
    same(estimateBestAngle([{ x: 30, y: 10 }, { x: 45, y: 20 }]).status, "too-few");
  }],

  // ---------- 요약 통계 ----------
  // ---------- 비교 실험(2단계): 숙임 기준, 횟수, 알림 ----------
  ["숙임 기준: 바른 자세 각도 + 추가 각도", () => {
    same(slouchThreshold(8.2), 23.2, "기본 15도");
    same(slouchThreshold(8.2, 10), 18.2, "10도");
  }],
  ["숙임: 기준을 5초 '넘게' 넘어야 1회, 딱 기준값은 넘은 것이 아니다", () => {
    const tr = new SlouchTracker(20, true);
    run(tr, 0, 5, 25);
    same(tr.slouchCount, 0, "딱 5초");
    same(tr.update(5100, 25), { showing: true, ring: true }, "5.1초");
    same(tr.slouchCount, 1, "횟수");
    run(tr, 5.2, 9, 25);
    same(tr.slouchCount, 1, "계속 숙여도 1회");
    const flat = new SlouchTracker(20, true);
    run(flat, 0, 10, 20);
    same(flat.slouchCount, 0, "기준과 같은 값");
  }],
  ["숙임: 알림 없음에서도 횟수는 똑같이 세고, 알림은 뜨지 않는다", () => {
    const on = new SlouchTracker(20, true);
    const off = new SlouchTracker(20, false);
    let shown = false;
    for (const tr of [on, off]) {
      for (let k = 0; k < 3; k++) {
        const r = [run(tr, k * 20, k * 20 + 8, 30), run(tr, k * 20 + 8.1, k * 20 + 19.9, 10)];
        if (tr === off && r.some((x) => x.showed || x.rings)) shown = true;
      }
    }
    same([on.slouchCount, off.slouchCount], [3, 3], "횟수");
    same([on.alertCount, off.alertCount, shown], [3, 0, false], "알림");
  }],
  ["숙임: 중간에 돌아오거나 측정 불가가 되면 처음부터 다시 센다", () => {
    const tr = new SlouchTracker(20, true);
    run(tr, 0, 3, 25);
    tr.update(3100, 19);
    run(tr, 3.2, 8, 25);
    same(tr.slouchCount, 0, "돌아왔다가 다시 4.8초");
    tr.update(8100, null);
    run(tr, 8.2, 13, 25);
    same(tr.slouchCount, 0, "측정 불가 뒤 4.8초");
  }],
  ["숙임: 화면이 꺼져 값이 끊긴 시간은 숙인 것으로 세지 않는다", () => {
    const tr = new SlouchTracker(20, true);
    run(tr, 0, 2, 25);
    same(tr.update(60000, 25).showing, false, "58초 끊긴 뒤 첫 값");
    same(tr.slouchCount, 0, "횟수");
  }],
  ["알림: 계속 숙이면 15초마다 다시 울리고, 알림 횟수는 1회", () => {
    const tr = new SlouchTracker(20, true);
    const { rings } = run(tr, 0, 40, 30);
    same(rings, 3, "소리 (5.1초, 20.1초, 35.1초)");
    same([tr.alertCount, tr.slouchCount], [1, 1], "알림·숙임 횟수");
  }],
  ["알림: 고친 뒤 금방 다시 숙이면 15초가 찰 때까지 기다린다 (횟수는 센다)", () => {
    const tr = new SlouchTracker(20, true);
    run(tr, 0, 6, 30); // 5.1초에 울림
    run(tr, 6.1, 7, 10);
    same(run(tr, 7.1, 20, 30), { rings: 0, showed: false }, "아직 15초 안 됨");
    same(tr.slouchCount, 2, "숙임은 2회");
    same(run(tr, 20.1, 21, 30), { rings: 1, showed: true }, "15초 지남");
  }],
  ["알림: 고치기까지 걸린 시간 = 알림이 뜬 순간부터 돌아온 순간까지", () => {
    const tr = new SlouchTracker(20, true);
    run(tr, 0, 8, 30);        // 5.1초에 알림
    tr.update(8100, 10);      // 8.1초에 고침 → 3초
    run(tr, 8.2, 30, 10);
    run(tr, 30.1, 40.1, 30);  // 35.2초에 알림
    tr.update(40200, 20);     // 40.2초에 고침(딱 기준값) → 5초
    same(tr.stats().fixSeconds, [3, 5]);
    run(tr, 60, 70, 30);      // 알림 뒤 측정 불가 → 언제 고쳤는지 모르므로 뺀다
    tr.update(70100, null);
    same([tr.alertCount, tr.stats().fixSeconds.length], [3, 2], "모르는 것은 뺌");
  }],
  ["알림: 1초에 재는 횟수가 달라도(5번, 30번) 결과가 같다", () => {
    for (const fps of [5, 30]) {
      const tr = new SlouchTracker(20, true);
      for (let i = 0; i <= 12 * fps; i++) tr.update((i * 1000) / fps, i < 10 * fps ? 30 : 10);
      same([tr.slouchCount, tr.alertCount], [1, 1], `1초 ${fps}번`);
      near(tr.stats().fixSeconds[0], 5, 0.25, `1초 ${fps}번 고친 시간`);
    }
  }],
  ["실험 요약: 평균, 넘은 비율, 유효 비율, 고친 시간 평균", () => {
    const records = [[1, 10, 1, 0, 0, 1], [2, 20, 1, 0, 0, 3], [3, 30, 1, 1, 0, 2], [4, 40, 1, 1, 1, 2], [5, null, 0, 0, 0, null]];
    const m = summarizeExperiment(records, { slouchCount: 2, alertCount: 2, ringCount: 3, fixSeconds: [3, 5] });
    same([m.meanAngle, m.overPct, m.validPct, m.retry], [25, 50, 80, false]);
    same([m.slouchCount, m.meanFixSec, m.fixedCount, m.meanTilt], [2, 4, 2, 2]);
    const none = summarizeExperiment([[1, null, 0, 0, 0, null]], { slouchCount: 0, alertCount: 0, ringCount: 0, fixSeconds: [] });
    same([none.meanAngle, none.overPct, none.meanFixSec, none.retry], [null, null, null, true], "잰 것이 없을 때");
    const of10 = (n) => Array.from({ length: 10 }, (_, i) => (i < n ? [i + 1, 10, 1, 0, 0, null] : [i + 1, null, 0, 0, 0, null]));
    const s0 = { slouchCount: 0, alertCount: 0, ringCount: 0, fixSeconds: [] };
    same([summarizeExperiment(of10(7), s0).retry, summarizeExperiment(of10(6), s0).retry], [false, true], "70%와 60%");
  }],
  ["몇 번째 측정: 같은 참여자의 마지막 번호 + 1", () => {
    const list = [{ kind: "exp", code: "A", round: 1 }, { kind: "exp", code: "A", round: 3 }, { kind: "session", code: "A" }, { kind: "exp", code: "B", round: 1 }];
    same([nextRound(list, "A"), nextRound(list, "B"), nextRound(list, "C")], [4, 2, 1]);
  }],
  ["CSV: 실험 파일과 요약 파일", () => {
    const base = {
      kind: "exp", code: "A", standAngle: 45, alertOn: true, round: 2, startedAt: "2026-12-27 14:00:00",
      upright: 8, extra: 15, threshold: 23, plannedSec: 2, discomfort: 3, side: "left", tiltMode: "on",
      records: [[1, 21.5, 1, 0, 0, 2.1], [2, 25, 1, 1, 1, 2.1]],
    };
    base.summary = summarizeExperiment(base.records, { slouchCount: 1, alertCount: 1, ringCount: 1, fixSeconds: [4] });
    const csv = experimentCsv(base);
    same(csv.charCodeAt(0), 0xfeff, "BOM");
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    for (const want of ["데이터 종류,실제 측정", "측정 종류,실험 측정", "독서대 각도(도),45", "알림,있음", "몇 번째 측정,2", "숙임 기준(도),23", "목·어깨 불편함(1~5),3"]) {
      same(lines.includes(want), true, want);
    }
    same(lines.slice(-3), ["경과 시간(초),목 각도(도),측정 가능(1/0),기준 초과(1/0),알림(1/0),카메라 기울기(도)", "1,21.5,1,0,0,2.1", "2,25,1,1,1,2.1"]);
    const off = { ...base, standAngle: null, alertOn: false, test: true };
    const rows = experimentSummaryCsv([base, off]).replace("\uFEFF", "").trim().split("\r\n").map((l) => l.split(","));
    same(rows.length, 3, "줄 수");
    same(rows.every((r) => r.length === rows[0].length), true, "열 개수");
    same(rows[2].slice(0, 7), ["테스트(가짜 데이터)", "실험 측정", "A", "평평", "", "없음", "2"]);
  }],

  ["CSV: 전체 1초 기록은 모든 측정을 한 표로 이어 붙인다", () => {
    const one = { kind: "exp", code: "A", standAngle: null, alertOn: false, round: 1, startedAt: "t", threshold: 23, records: [[1, 10, 1, 0, 0, null], [2, 25, 1, 1, 0, null]] };
    const lines = allSecondsCsv([one, { ...one, kind: "stand", standAngle: 45, records: [[1, 9, 1, 0, 0, 1.5]] }]).replace("\uFEFF", "").trim().split("\r\n");
    same(lines.length, 4, "줄 수");
    same(lines[2], "실제 측정,실험 측정,A,평평,없음,1,t,23,2,25,1,1,0,");
    same(lines[3], "실제 측정,각도 추천,A,독서대 45°,없음,1,t,23,1,9,1,0,0,1.5");
  }],

  // ---------- 두 조건 비교(3단계) ----------
  ["비교: 참여자별 차이와 전체 평균 (측정을 많이 한 사람도 한 명으로 센다)", () => {
    const r = compareConditions([
      exp("A", false, 30), exp("A", false, 20), exp("A", true, 15), // A: 25 → 15
      exp("B", false, 20), exp("B", true, 22),                      // B: 20 → 22
    ], "alert", "meanAngle");
    same(r.rows.map((x) => [x.code, x.a, x.b, x.diff]), [["A", 25, 15, -10], ["B", 20, 22, 2]]);
    same(r.mean, { a: 22.5, b: 18.5, diff: -4 }, "전체 평균");
    same([r.lower, r.higher], [1, 1], "줄어든 사람, 늘어난 사람");
  }],
  ["비교: 다른 조건이 같은 측정끼리만 짝짓는다", () => {
    const mixed = [exp("A", false, 30, { standAngle: null }), exp("A", true, 10, { standAngle: 45 })];
    const r = compareConditions(mixed, "alert", "meanAngle");
    same([r.rows.length, r.mean], [0, null], "평평+알림 없음 vs 독서대+알림 있음");
    same(r.missing, [{ code: "A", reason: "책 놓는 방법이 같은 짝이 없어요" }]);
    const four = [...mixed, exp("A", true, 24, { standAngle: null }), exp("A", false, 14, { standAngle: 45 })];
    same(compareConditions(four, "alert", "meanAngle").rows[0], { code: "A", a: 22, b: 17, diff: -5, mixedThreshold: false }, "평평 30→24, 독서대 14→10");
    same(compareConditions(four, "book", "meanAngle").rows[0], { code: "A", a: 27, b: 12, diff: -15, mixedThreshold: false }, "책 비교");
  }],
  ["비교: 유효 70% 미만, 계획의 절반도 못 잰 측정, 각도 추천 측정은 뺀다", () => {
    const bad = exp("A", true, 5);
    bad.summary.retry = true;
    const r = compareConditions([
      exp("A", false, 30), bad, exp("A", true, 6, { plannedSec: 1201 }), exp("A", true, 7, { kind: "stand" }),
    ], "alert", "meanAngle");
    same([r.rows.length, r.excluded], [0, 2]);
    same(r.missing[0].reason, "'알림 있음' 측정이 없어요");
    same(compareConditions([exp("A", false, 30), exp("A", true, 6, { plannedSec: 1200 })], "alert", "meanAngle").rows.length, 1, "딱 절반은 씀");
  }],
  ["비교: 횟수는 잰 시간 10분당으로 바꾼다, 불편함을 안 넣은 측정은 그 값에서만 뺀다", () => {
    const off = exp("A", false, 30, { discomfort: null });
    off.summary.slouchCount = 6; // 600초 → 10분당 6회
    const on = exp("A", true, 20);
    on.summary.totalSec = 1200;
    on.summary.validPct = 75;    // 잰 시간 900초(15분)에 3회 → 10분당 2회
    on.summary.slouchCount = 3;
    same(compareConditions([off, on], "alert", "slouch").rows[0].diff, -4);
    same(compareConditions([off, on], "alert", "discomfort").rows.length, 0, "불편함");
    same(compareConditions([off, { ...on, threshold: 30 }], "alert", "slouch").rows[0].mixedThreshold, true, "기준이 다르면 표시");
    same(compareConditions([off, { ...on, threshold: 30 }], "alert", "meanAngle").rows[0].mixedThreshold, false, "평균 각도는 기준과 상관없음");
  }],
  ["비교: 예시 기록과 비교 표 CSV", () => {
    const list = exampleSessions();
    same(list.every((s) => s.test === true), true, "모두 테스트 표시");
    const r = compareConditions(list, "alert", "meanAngle");
    same([r.rows.length, r.lower, r.higher], [4, 3, 1]);
    const d = compareConditions(list, "alert", "discomfort").mean;
    same([d.a, d.b, d.diff], [3.3, 2.5, -0.8], "표의 차이가 눈으로 뺀 값과 같다");
    const lines = comparisonCsv(list, "alert", true).replace("\uFEFF", "").trim().split("\r\n");
    same(lines.length, 1 + 4 * 5, "값 4가지 × (4명 + 평균)");
    same(lines[1], "테스트(가짜 데이터),평균 목 각도,°,A,27,19,-8");
  }],

  // ---------- 독서대 추천 판단 ----------
  ["추천: 평균 목 각도가 가장 작은 각도 + 추정 최적 각도", () => {
    const a = analyzeStand([
      { standAngle: 30, order: 2, meanAngle: 25, overPct: 80, validPct: 95, discomfort: 3 },
      { standAngle: 45, order: 1, meanAngle: 15, overPct: 20, validPct: 95, discomfort: 2 },
      { standAngle: 60, order: 3, meanAngle: 25, overPct: 70, validPct: 95, discomfort: 3 },
    ], null);
    same(a.best.standAngle, 45, "추천");
    same(a.fit.status, "ok", "추정 상태");
    near(a.fit.x, 45, 0.05, "추정 최적");
    same(a.verifyError, null, "검증 기록 없음");
    same(a.verdict, "unknown", "검증 기록이 없으면 판단 못 함");
    same(a.discomfortWarning, null, "불편함 경고");
    same(a.lowTrust, [], "신뢰 낮음");
  }],
  ["추천: 1등과 2등 차이가 검증 오차보다 작으면 표시한다", () => {
    const rows = [
      { standAngle: 30, order: 1, meanAngle: 16, overPct: 0, validPct: 95, discomfort: 3 },
      { standAngle: 45, order: 2, meanAngle: 15, overPct: 0, validPct: 95, discomfort: 3 },
      { standAngle: 60, order: 3, meanAngle: 25, overPct: 0, validPct: 95, discomfort: 3 },
    ];
    const gap = analyzeStand(rows, null).gap;
    same(analyzeStand(rows, gap + 0.5).verdict, "unclear", "오차가 더 큼");
    same(analyzeStand(rows, gap - 0.5).verdict, "clear", "오차가 더 작음");
    same(analyzeStand(rows, gap).verdict, "clear", "차이와 오차가 같으면 '작다'가 아님");
    const tie = rows.map((x) => ({ ...x, meanAngle: 15 }));
    same(analyzeStand(tie, null).verdict, "unclear", "똑같으면 오차를 몰라도 뚜렷하지 않음");
  }],
  ["추천: 추천 각도가 다른 각도보다 2점 이상 더 불편하면 경고", () => {
    const a = analyzeStand([
      { standAngle: 30, order: 1, meanAngle: 20, overPct: 0, validPct: 95, discomfort: 1 },
      { standAngle: 45, order: 2, meanAngle: 15, overPct: 0, validPct: 95, discomfort: 3 },
      { standAngle: 60, order: 3, meanAngle: 25, overPct: 0, validPct: 95, discomfort: 2 },
    ], null);
    same(a.discomfortWarning, { standAngle: 30, discomfort: 1 });
    same([discomfortOf({ comfort: 5 }), discomfortOf({ comfort: 1 }), discomfortOf({})], [1, 5, null], "예전 편안함 점수는 뒤집기");
  }],
  ["추천: 유효 데이터 70% 미만은 '신뢰 낮음', 평균이 없는 측정은 순위에서 뺀다", () => {
    const a = analyzeStand([
      { standAngle: 30, order: 1, meanAngle: null, overPct: null, validPct: 0, discomfort: 3 },
      { standAngle: 45, order: 2, meanAngle: 15, overPct: 0, validPct: 69.9, discomfort: 3 },
      { standAngle: 60, order: 3, meanAngle: 25, overPct: 0, validPct: 70, discomfort: 3 },
    ], null);
    same(a.lowTrust, [30, 45], "신뢰 낮음");
    same(a.best.standAngle, 45, "추천");
    same(a.fit.status, "too-few", "점이 2개뿐");
  }],
  ["검증: 평균 오차는 |앱 − 각도기|의 평균, 값을 안 넣은 줄은 뺀다", () => {
    near(meanAbsError([
      { appAngle: 20, manual: 22 },
      { appAngle: 30, manual: 29 },
      { appAngle: 40, manual: null },
    ]), 1.5, 1e-9);
    same(meanAbsError([{ appAngle: 20, manual: null }]), null, "기록 없음");
  }],

  // ---------- 테스트 모드(가짜 데이터) ----------
  ["테스트 모드: 가짜 좌표를 실제 계산에 넣으면 정한 정답 각도가 나온다 (쪽도 바뀌지 않는다)", () => {
    const lock = new SideLock();
    for (let t = 0; t < 40; t += 0.1) {
      const lm = fakeLandmarks(t);
      const m = measureNeck(lm, FAKE_WIDTH, FAKE_HEIGHT, null, lock.update(lm));
      if (fakeHidden(t)) same(m.ok, false, `${t.toFixed(1)}초 가림`);
      else {
        same(m.side, "left", `${t.toFixed(1)}초 재는 쪽`);
        near(m.angle, fakeAngle(t), 1e-6, `${t.toFixed(1)}초 각도`);
      }
    }
    // 이 가짜 데이터에는 반대쪽(오른쪽)이 더 잘 보이는 순간이 있어야 시험이 의미가 있다
    let rightWins = false;
    for (let t = 0; t < 40; t += 0.1) if (pickSide(fakeLandmarks(t)).side === "right") rightWins = true;
    same(rightWins, true, "오른쪽이 더 잘 보이는 순간");
    same(LM.LEFT_EAR, 7);
  }],
  ["CSV: 가짜 기록에는 '테스트', 실제 기록에는 '실제 측정'이라고 남는다", () => {
    const csv = verifyCsv([
      { time: "t", appAngle: 20, manual: 18, tilt: null, side: "left", test: true },
      { time: "t", appAngle: 20, manual: 22, tilt: 1.5, side: "right" },
    ]);
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    same(lines[1], "1,t,20,18,2,2,,왼쪽,테스트(가짜 데이터)");
    same(lines[2], "2,t,20,22,-2,2,1.5,오른쪽,실제 측정");
    same(csv.charCodeAt(0), 0xfeff, "엑셀용 BOM");
    const summary = { totalSec: 1, validPct: 100, meanAngle: 10, overPct: 0, alertCount: 0 };
    same(sessionCsv({ test: true, summary, records: [] }).includes("데이터 종류,테스트(가짜 데이터)"), true, "세션");
  }],

  // ---------- 정확도 높이기: 기울기 보정, 옆모습 점검, 중앙값, 기준 자세 ----------
  ["기울기 보정: 위쪽 방향을 바꿔 끼우지 않으면 예전 식과 같다", () => {
    near(neckAngleDeg({ x: 200, y: 50 }, { x: 100, y: 150 }, upFromTilt(0)), 45, 1e-9);
  }],
  ["기울기 보정: 카메라가 10° 기울어 귀가 사진에서 10° 기운 선 위에 있으면 0°", () => {
    // 진짜 위쪽이 사진에서 오른쪽으로 10° 기울어 보이는 경우
    const up = upFromTilt(10);
    const shoulder = { x: 100, y: 200 };
    const ear = { x: shoulder.x + 100 * up.x, y: shoulder.y + 100 * up.y };
    near(neckAngleDeg(ear, shoulder, up), 0, 1e-9, "보정함");
    near(neckAngleDeg(ear, shoulder), 10, 1e-9, "보정 안 하면 10° 틀림");
  }],
  ["기울기 보정: 진짜 목 각도 20°를 기울어진 카메라로 찍어도 20°", () => {
    for (const tilt of [-15, -5, 7, 12]) {
      const up = upFromTilt(tilt);
      const forward = upFromTilt(tilt + 20); // 진짜 위쪽에서 20° 더 돈 방향
      const shoulder = { x: 300, y: 300 };
      const ear = { x: shoulder.x + 80 * forward.x, y: shoulder.y + 80 * forward.y };
      near(neckAngleDeg(ear, shoulder, up), 20, 1e-9, `기울기 ${tilt}°`);
    }
  }],
  ["기울기 센서: 폰을 세로로 똑바로 세우면 0°", () => {
    near(tiltFromGravity(0, 9.81, 0, 0, "environment").tilt, 0, 1e-9);
  }],
  ["기울기 센서: 폰을 시계 방향으로 10° 돌리면 진짜 위쪽이 사진 왼쪽으로 10° (후면)", () => {
    const r = (10 * Math.PI) / 180;
    // 폰이 시계 방향으로 돌면, 폰 기준으로 본 위쪽은 반시계 방향으로 돈다
    near(tiltFromGravity(-9.81 * Math.sin(r), 9.81 * Math.cos(r), 0, 0, "environment").tilt, -10, 1e-9);
  }],
  ["기울기 센서: 전면 카메라는 좌우가 뒤집혀 부호가 반대", () => {
    const r = (10 * Math.PI) / 180;
    near(tiltFromGravity(-9.81 * Math.sin(r), 9.81 * Math.cos(r), 0, 0, "user").tilt, 10, 1e-9);
  }],
  ["기울기 센서: 폰을 가로로 돌려도(화면 90°) 똑바로면 0°", () => {
    // 왼쪽으로 눕혀 가로로 세우면 폰의 오른쪽(x)이 위를 향한다
    near(tiltFromGravity(9.81, 0, 0, 90, "environment").tilt, 0, 1e-9, "90°");
    near(tiltFromGravity(-9.81, 0, 0, 270, "environment").tilt, 0, 1e-9, "270°");
  }],
  ["기울기 센서: 부호를 반대로 주는 기기도 같은 값", () => {
    const r = (10 * Math.PI) / 180;
    near(tiltFromGravity(9.81 * Math.sin(r), -9.81 * Math.cos(r), 0, 0, "environment").tilt, -10, 1e-9);
  }],
  ["기울기 센서: 뒤로 젖혀도(세로 성분만 줄어도) 좌우 기울기는 같다, 너무 눕히면 측정 안 함", () => {
    const r = (10 * Math.PI) / 180;
    const k = Math.cos((40 * Math.PI) / 180); // 40° 뒤로 젖힘
    const z = 9.81 * Math.sin((40 * Math.PI) / 180);
    near(tiltFromGravity(-9.81 * k * Math.sin(r), 9.81 * k * Math.cos(r), z, 0, "environment").tilt, -10, 1e-9, "젖힘");
    same(tiltFromGravity(0, 1, 9.81, 0, "environment").flat, true, "책상에 눕힘");
  }],
  ["옆모습 점검: 두 어깨가 겹치면 0, 정면이면 크다", () => {
    const side = landmarks({ 11: { x: 0.5, y: 0.6, visibility: 0.9 }, 12: { x: 0.5, y: 0.6, visibility: 0.2 } });
    near(sideViewRatio(side, 640, 480, { x: 320, y: 188 }, { x: 320, y: 288 }), 0, 1e-9, "옆");
    const front = landmarks({ 11: { x: 0.65, y: 0.6, visibility: 0.9 }, 12: { x: 0.35, y: 0.6, visibility: 0.9 } });
    near(sideViewRatio(front, 640, 480, { x: 320, y: 188 }, { x: 320, y: 288 }), 1.92, 1e-9, "정면");
  }],
  ["중앙값: 튀는 값 하나에 흔들리지 않는다 (평균과 비교)", () => {
    same(median([20, 21, 19, 80, 20]), 20, "홀수 개");
    same(median([10, 30]), 20, "짝수 개");
    same(median([]), null, "없음");
  }],

  // ---------- CSV ----------
  ["CSV: 쉼표·따옴표가 든 칸은 따옴표로 감싼다", () => {
    same(toCsv([["a,b", 'c"d', 1, null]]), '﻿"a,b","c""d",1,\r\n');
  }],
  ["CSV: 세션 파일에 요약과 1초별 기록(기준 대비·카메라 기울기 포함)이 들어간다", () => {
    const csv = sessionCsv({
      code: "A", condition: "평평", mode: "ON", startedAt: "2026-11-11 14:00:00",
      threshold: 20, holdSec: 5, plannedSec: 2, tiltMode: "on", model: "보통 (full)",
      resolution: "1280×720", secondStat: "median",
      summary: { totalSec: 2, validPct: 50, meanAngle: 21.5, overPct: 100, alertCount: 0, baseline: 8, meanDelta: 13.5, meanTilt: 2.1 },
      records: [[1, 21.5, 1, 0, 2.1], [2, null, 0, 0, null]],
    });
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    same(lines[1], "데이터 종류,실제 측정");
    same(lines[2], "참여자 코드,A");
    same(lines.includes("평균 목 각도(도),21.5"), true, "요약");
    same(lines.includes("기준 자세 각도(도),8"), true, "기준 자세");
    same(lines.includes("카메라 기울기 보정,사용(센서로 자동 보정)"), true, "기울기 보정");
    same(lines.includes("1초 대표값,그 1초 동안 잰 값의 중앙값"), true, "중앙값");
    same(lines.at(-3), "경과 시간(초),목 각도(도),기준 대비(도),측정 가능(1/0),알림 표시(1/0),카메라 기울기(도)");
    same(lines.at(-2), "1,21.5,13.5,1,0,2.1");
    same(lines.at(-1), "2,,,0,0,");
  }],
  ["CSV: 예전 기록(기준 자세·기울기 없음)도 내려받을 수 있다", () => {
    const csv = sessionCsv({
      code: "A", condition: "평평", mode: "OFF", startedAt: "2026-11-11 14:00:00",
      threshold: 20, plannedSec: 1,
      summary: { totalSec: 1, validPct: 100, meanAngle: 10, overPct: 0, alertCount: 0 },
      records: [[1, 10, 1, 0]],
    });
    const lines = csv.replace("\uFEFF", "").trim().split("\r\n");
    same(lines.includes("기준 자세 각도(도),안 잼"), true, "기준 자세");
    same(lines.includes("1초 대표값,그 1초 동안 잰 값의 평균"), true, "예전 방식");
    same(lines.at(-1), "1,10,,1,0,");
  }],
  ["CSV: 각도 추천 파일", () => {
    const run = { code: "B", results: [
      { standAngle: 60, order: 1, meanAngle: 20, overPct: 30, validPct: 95, discomfort: 3 },
      { standAngle: 45, order: 2, meanAngle: 15, overPct: 20, validPct: 95, discomfort: 2 },
      { standAngle: 30, order: 3, meanAngle: 25, overPct: 60, validPct: 95, comfort: 1 },
    ] };
    const lines = standCsv(run, analyzeStand(run.results, 2)).replace("\uFEFF", "").trim().split("\r\n");
    same(lines[0].split(",").length, lines[1].split(",").length, "열 개수");
    same(lines[1].startsWith("실제 측정,B,30,3,25,60,5,95,,5,2,평균 오차보다 작지 않음,"), true, lines[1]);
    same(lines[2].startsWith("실제 측정,B,45,2,15,20,2,95,추천,5,2,"), true, lines[2]);
  }],

  // ---------- 고개 숙임 (귀→눈) ----------
  ["머리 각도: 귀와 눈의 높이가 같으면 0°", () => {
    near(headAngleDeg({ x: 100, y: 100 }, { x: 150, y: 100 }), 0);
    near(headAngleDeg({ x: 100, y: 100 }, { x: 50, y: 100 }), 0);
  }],
  ["머리 각도: 아래로 숙이면 +, 위로 들면 − (왼쪽을 보든 오른쪽을 보든 같음)", () => {
    for (const dir of [1, -1]) {
      near(headAngleDeg({ x: 100, y: 100 }, { x: 100 + dir * 50, y: 150 }), 45, 1e-9, "아래 대각선");
      near(headAngleDeg({ x: 100, y: 100 }, { x: 100 + dir * 50, y: 50 }), -45, 1e-9, "위 대각선");
      near(headAngleDeg({ x: 100, y: 100 }, { x: 100 + dir * Math.sqrt(3) * 10, y: 110 }), 30, 1e-9, "30°");
    }
    near(headAngleDeg({ x: 100, y: 100 }, { x: 100, y: 150 }), 90, 1e-9, "바로 아래");
  }],
  ["머리 각도: 가로·세로 비율이 다른 화면에서도 정확하다 (픽셀로 바꾼 뒤 계산)", () => {
    for (const [w, h] of [[1280, 720], [720, 1280], [640, 480]]) {
      for (const want of [-20, 0, 30, 60]) {
        const r = (want * Math.PI) / 180;
        const ear = { x: 0.5, y: 0.4, visibility: 0.9 };
        const eye = { x: 0.5 - (60 * Math.cos(r)) / w, y: 0.4 + (60 * Math.sin(r)) / h, visibility: 0.9 };
        const m = measureHead(landmarks({ 7: ear, 2: eye }), w, h);
        near(m.angle, want, 1e-9, `${w}×${h}`);
      }
    }
  }],
  ["머리 각도: 왼쪽은 귀 7·눈 2, 오른쪽은 귀 8·눈 5를 쓴다", () => {
    same(HEAD_POINTS, { left: [7, 2], right: [8, 5] });
    const at = (x, y, visibility) => ({ x, y, visibility });
    // 왼쪽은 +45°, 오른쪽은 −45°가 나오게 놓는다 (정사각형 화면)
    const both = (left, right) => landmarks({ 7: at(0.5, 0.5, left), 2: at(0.6, 0.6, left), 8: at(0.5, 0.5, right), 5: at(0.6, 0.4, right) });
    const l = measureHead(both(0.9, 0.6), 100, 100);
    const r = measureHead(both(0.6, 0.9), 100, 100);
    same([l.side, Math.round(l.angle), r.side, Math.round(r.angle)], ["left", 45, "right", -45], "더 잘 보이는 쪽");
    same(measureHead(both(0.9, 0.6), 100, 100, null, "right").side, "right", "고정한 쪽이 우선");
    const lock = new SideLock(HEAD_POINTS);
    for (let i = 0; i < 10; i++) lock.update(both(0.9, 0.6));
    same([lock.update(both(0.6, 0.9)), lock.locked], ["left", true], "정한 쪽을 유지");
  }],
  ["머리 각도: 귀나 눈의 visibility가 0.5보다 작으면 측정 불가, 어깨는 안 보여도 된다", () => {
    const p = (visibility) => ({ x: 0.5, y: 0.5, visibility });
    const eye = (visibility) => ({ x: 0.6, y: 0.5, visibility });
    same(measureHead(landmarks({ 7: p(0.49), 2: eye(0.9) }), 100, 100, null, "left").reason, "귀가 잘 보이지 않아요");
    same(measureHead(landmarks({ 7: p(0.9), 2: eye(0.49) }), 100, 100, null, "left").reason, "눈이 잘 보이지 않아요");
    same(measureHead(landmarks({ 7: p(0.5), 2: eye(0.5) }), 100, 100, null, "left").ok, true, "딱 0.5");
    same(measureHead(null, 100, 100).ok, false, "사람 없음");
  }],
  ["머리 각도: 폰이 기울어도 실제 각도가 나온다 (양쪽 방향)", () => {
    for (const tilt of [-10, 0, 10]) {
      const u = upFromTilt(tilt);
      const right = { x: -u.y, y: u.x }; // 사진 안의 진짜 수평 방향
      const r = (25 * Math.PI) / 180;
      for (const dir of [1, -1]) {
        const ear = { x: 300, y: 300 };
        const eye = {
          x: ear.x + 50 * (dir * right.x * Math.cos(r) - u.x * Math.sin(r)),
          y: ear.y + 50 * (dir * right.y * Math.cos(r) - u.y * Math.sin(r)),
        };
        near(headAngleDeg(ear, eye, u), 25, 1e-9, `기울기 ${tilt}°, 방향 ${dir}`);
      }
    }
  }],
  ["고개 숙임: 1·2·3분 값은 앞뒤 5초(10초) 평균 − 기준, 그리고 세 값의 평균", () => {
    // 창 안의 10초만 10°, 20°, 33°이고 나머지는 99° → 창 밖의 값이 섞이면 바로 드러난다
    const inside = (t, at) => t >= at - 4 && t <= at + 5;
    const records = headRecords(HEAD_SEC, -5, (t) => (inside(t, 60) ? 10 : inside(t, 120) ? 20 : inside(t, 180) ? 33 : 99));
    const s = summarizeHead(records, -5);
    same(HEAD_SEC, 185, "3분 시점의 뒤 5초까지");
    same(s.points.map((p) => [p.minute, p.angle, p.delta]), [[1, 10, 15], [2, 20, 25], [3, 33, 38]]);
    same([s.meanDelta, s.validPct, s.retry], [26, 100, false], "(15+25+38)÷3");
  }],
  ["고개 숙임: 못 잰 초는 빼고, 시점의 절반도 못 쟀거나 일찍 끝나면 값을 비운다", () => {
    const some = summarizeHead(headRecords(185, 0, (t) => (t > 55 && t <= 60 ? null : 12)), 0);
    same([some.points[0].delta, some.meanDelta], [12, 12], "10초 중 5초 측정 가능");
    const lost = summarizeHead(headRecords(185, 0, (t) => (t > 55 && t <= 61 ? null : 12)), 0);
    same([lost.points[0].delta, lost.meanDelta, lost.retry], [null, null, true], "4초만 측정 가능");
    const early = summarizeHead(headRecords(180, 0, () => 12), 0);
    same([early.points.map((p) => p.delta), early.meanDelta, early.retry], [[12, 12, null], null, true], "3분에서 멈춤");
  }],
  ["CSV: 고개 숙임 파일 (세 시점, 평균, 조건, 편안함)", () => {
    const records = headRecords(185, -5, () => 10);
    const s = { code: "P1", condition: "C", startedAt: "t", base: -5, comfort: 4, side: "left", tiltMode: "off", model: "m", resolution: "r", records, summary: summarizeHead(records, -5) };
    const text = headCsv(s);
    same(text.charCodeAt(0), 0xfeff, "BOM");
    for (const want of ["측정 종류,고개 숙임", "조건,C", "정면 기준 머리 각도(도),-5", "1분 고개 숙임 변화량(도),15", "2분 고개 숙임 변화량(도),15", "3분 고개 숙임 변화량(도),15", "세 시점 평균 변화량(도),15", "편안함(1~5·5가 매우 편함),4", "185,10,15,1,"]) {
      same(text.split("\r\n").includes(want), true, want);
    }
    const lines = headSummaryCsv([s, { ...s, test: true }]).trim().split("\r\n");
    same([lines.length, lines[2].startsWith("테스트(가짜 데이터),고개 숙임,P1,C,")], [3, true]);
  }],
  ["테스트 모드: 가짜 머리 각도가 정답과 같다 (기준 −10°)", () => {
    for (const t of [0, 12.3, 60, 75]) {
      near(measureHead(fakeLandmarks(t), FAKE_WIDTH, FAKE_HEIGHT, null, "left").angle, fakeHeadAngle(t), 1e-9);
    }
    near(measureHead(fakeLandmarks(3, FAKE_WIDTH, FAKE_HEIGHT, true), FAKE_WIDTH, FAKE_HEIGHT, null, "left").angle, FAKE_HEAD_FRONT, 1e-9);
  }],
];

/** 모든 테스트를 돌리고 결과 목록을 돌려준다 */
export function runAll() {
  return cases.map(([name, fn]) => {
    try {
      fn();
      return { name, ok: true };
    } catch (err) {
      return { name, ok: false, message: err.message };
    }
  });
}
