// ============================================================
// app.js — 화면 동작 (버튼, 측정 진행, 결과 표시)
// 핵심 계산은 angle.js(목 각도), head.js(머리 각도), quadfit.js(2차 곡선), stats.js(통계)에 있다.
// ============================================================

import { measureNeck, MovingAverage, median, SIDE_VIEW_LIMIT, SideLock, upFromTilt, NECK_POINTS } from "./angle.js";
import { measureHead, summarizeHead, headCsv, headSummaryCsv, HEAD_POINTS, HEAD_SEC, CONDITIONS } from "./head.js";
import { fakeLandmarks, drawFakeScene, exampleSessions, FAKE_WIDTH, FAKE_HEIGHT } from "./fake.js";
import { startTilt, currentTilt, tiltMessage } from "./tilt.js";
import { evalQuadratic } from "./quadfit.js";
import {
  meanAbsError, discomfortOf, analyzeStand, round1, LOW_TRUST_PCT,
  sessionCsv, verifyCsv, standCsv,
  tiltLabel, sideLabel,
} from "./stats.js";
import {
  SlouchTracker, slouchThreshold, summarizeExperiment, nextRound, bookLabel, alertLabel,
  experimentCsv, experimentSummaryCsv, allSecondsCsv, DEFAULT_EXTRA_DEG, RETRY_PCT,
} from "./experiment.js";
import { compareConditions, comparisonCsv, COMPARISONS, METRICS } from "./compare.js";
import * as store from "./storage.js";
import {
  loadPose, detect, startCamera, stopCamera, cameraIsOn, cameraErrorMessage, MODELS, loadedModel,
} from "./pose.js";

const $ = (id) => document.getElementById(id);

/** 요소 만들기 도우미. 글자는 항상 textContent로 넣는다(입력한 글자가 코드로 실행되지 않게) */
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "onclick") node.addEventListener("click", v);
    else node.setAttribute(k, v);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
}

// ---------------- 작은 도우미들 ----------------

const pad2 = (n) => String(n).padStart(2, "0");
const mmss = (sec) => `${pad2(Math.floor(sec / 60))}:${pad2(Math.floor(sec % 60))}`;
const deg = (v) => (v == null ? "–" : `${v}°`);
const pct = (v) => (v == null ? "–" : `${v}%`);

/** 지금 시각을 "2026-11-11 14:03:05" 꼴로 (이 기기의 시간대) */
function localStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** CSV 글자를 파일로 내려받게 한다 */
function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** 파일 이름에 쓸 수 없는 글자를 뺀다 */
function fileSafe(...parts) {
  return parts
    .map((p) => String(p).trim().replace(/[\\/:*?"<>|\s]+/g, "-"))
    .filter(Boolean)
    .join("_");
}
const stampForFile = (stamp) => stamp.replace(/[-:]/g, "").replace(" ", "-").slice(0, 13);

function numberFrom(id) {
  const v = Number($(id).value);
  return Number.isFinite(v) ? v : NaN;
}

// ---------------- 저장된 것들 ----------------

const settings = { facing: "environment", tiltOn: true, model: "full", ...store.load("settings", {}) };

// 테스트 모드: 카메라 대신 가짜 자세 데이터(fake.js)로 앱을 돌려 본다.
// 기록은 이름 앞에 "test."를 붙인 다른 칸에 저장해서 실제 기록과 절대 섞이지 않게 한다.
// 켠 상태를 저장하지 않으므로, 페이지를 새로 열면 항상 실제 측정으로 시작한다.
let testMode = false;
const keyOf = (name) => (testMode ? `test.${name}` : name);
const loadList = (name) => store.load(keyOf(name), []);
const saveList = (name, list) => store.save(keyOf(name), list);
const testMark = () => (testMode ? { test: true } : {});

const getSessions = () => loadList("sessions");
const getStands = () => loadList("stands");
const getVerify = () => loadList("verify");
const getHeads = () => loadList("heads"); // 고개 숙임 측정 (다른 측정과 섞이지 않게 따로 둔다)

// ---------------- 화면 전환 ----------------

const video = $("cam");
const overlay = $("overlay");
const stage = $("stage");

/** 카메라가 필요한 화면 */
const CAMERA_SCREENS = new Set(["prep", "baseline", "measuring", "verify", "stand-score"]);
/** 참여자가 자기 모습을 보지 않도록 카메라 화면을 숨기는 화면 */
const HIDDEN_CAMERA = new Set(["baseline", "measuring"]);

let currentScreen = "home";
let cameraToken = 0;     // 화면이 바뀌면 늘어난다 → 늦게 끝난 카메라 준비를 무시하는 데 쓴다
let measuring = null;    // 측정 중이면 그 측정을 끝내는 함수들
let standRun = null;     // 독서대 추천 진행 상태

function show(name) {
  currentScreen = name;
  for (const sec of document.querySelectorAll("[data-screen]")) sec.hidden = sec.dataset.screen !== name;

  if (!CAMERA_SCREENS.has(name)) {
    cameraToken += 1;
    stopLoop();
    stopCamera(video);
    clearFreeze();
  }
  // 카메라 화면은 자세 잡기·검증에서만 보인다. 측정 중에는 숨긴다.
  stage.hidden = !CAMERA_SCREENS.has(name) || name === "stand-score";
  stage.classList.toggle("concealed", HIDDEN_CAMERA.has(name));
  stage.classList.toggle("mirror", source.mirrored());
  stage.classList.toggle("fake", testMode);
  $("live-angle").hidden = name !== "verify"; // 실시간 각도는 정확도 검증 화면에서만 보여 준다
  loopPaused = !(name === "prep" || name === "verify" || HIDDEN_CAMERA.has(name));
  if (!HIDDEN_CAMERA.has(name)) frameHandler = null;

  $("btn-home").hidden = name === "home" || HIDDEN_CAMERA.has(name);
  document.body.classList.toggle("is-measuring", HIDDEN_CAMERA.has(name));
  window.scrollTo(0, 0);
}

function goHome() {
  if (standRun && !window.confirm("각도 추천을 잠깐 멈출까요? 지금까지 잰 각도는 저장되어 있고, '각도 추천'에서 이어서 할 수 있어요.")) return;
  standRun = null;
  show("home");
  $("storage-warning").hidden = store.isPersistent();
}

function go(name) {
  if (name === "home") return goHome();
  if (name === "verify") return openVerify();
  if (name === "history") return openHistory();
  if (name === "session-setup") return openExperimentSetup();
  if (name === "stand-setup") return openStandSetup();
  if (name === "compare") return openCompare();
  if (name === "head-setup") return openHeadSetup();
  show(name);
}

for (const btn of document.querySelectorAll("[data-go]")) {
  btn.addEventListener("click", () => {
    if (btn.dataset.go === "home") standRun = null; // 결과 화면의 "처음으로"는 묻지 않는다
    go(btn.dataset.go);
  });
}
$("btn-home").addEventListener("click", goHome);

// ---------------- 카메라 + 자세 인식 반복 ----------------

let loopOn = false;
let loopPaused = true;
let lastDetect = 0;
let frameHandler = null; // 프레임마다 불리는 함수 (측정 결과, 지금 시각 ms, 기울기 상태)

// 영상이 나오는 곳. 실제 카메라와 테스트 모드의 가짜 장면을 같은 방법으로 쓰게 해 준다.
const fakeSeconds = () => (performance.now() - fakeStart) / 1000;
let fakeStart = 0;
const source = {
  on: () => testMode || cameraIsOn(),
  ready: () => testMode || (video.readyState >= 2 && video.videoWidth > 0),
  width: () => (testMode ? FAKE_WIDTH : video.videoWidth),
  height: () => (testMode ? FAKE_HEIGHT : video.videoHeight),
  landmarks: () => (testMode ? fakeLandmarks(fakeSeconds(), FAKE_WIDTH, FAKE_HEIGHT, currentScreen === "baseline") : detect(video)),
  mirrored: () => !testMode && settings.facing === "user",
};

// 재는 쪽(왼쪽/오른쪽)은 카메라를 연 뒤 처음 1초 동안 정하고, 측정이 끝날 때까지 유지한다
const sideLock = new SideLock();

/** 지금 무엇을 재는가: "neck" 목 각도(귀·어깨), "head" 머리 각도(귀·눈) */
let target = "neck";
const TARGETS = {
  neck: { points: NECK_POINTS, measure: measureNeck, parts: "귀와 어깨", partsIs: "귀와 어깨가", sideWarn: "목 각도가 실제보다 작게 나와요" },
  head: { points: HEAD_POINTS, measure: measureHead, parts: "귀와 눈", partsIs: "귀와 눈이", sideWarn: "머리 각도가 틀어져요" },
};
function setTarget(next) {
  if (next === target) return;
  target = next;
  sideLock.points = TARGETS[next].points;
  sideLock.reset();
}

const DETECT_EVERY_MS = 100; // 1초에 약 10번 잰다 (배터리·발열을 줄이려고)

function startLoop() {
  if (loopOn) return;
  loopOn = true;
  requestAnimationFrame(loopTick);
}
function stopLoop() {
  loopOn = false;
  clearOverlay();
}

function loopTick() {
  if (!loopOn) return;
  requestAnimationFrame(loopTick);
  const now = performance.now();
  if (loopPaused || now - lastDetect < DETECT_EVERY_MS) return;
  if (!source.ready()) return;
  lastDetect = now;

  const t = readTilt();
  const tilt = t.status === "on" ? t.tilt : null;
  let landmarks = null;
  let m;
  try {
    landmarks = source.landmarks();
    m = TARGETS[target].measure(landmarks, source.width(), source.height(), tilt, sideLock.update(landmarks));
  } catch {
    m = { ok: false, reason: "인식 중 오류가 났어요" };
  }
  if (currentScreen === "prep" || currentScreen === "verify") drawOverlay(m, landmarks, tilt);
  if (frameHandler) frameHandler(m, Date.now(), t);
}

/** 지금 카메라 기울기 (보정을 끄면 status "off") */
function readTilt() {
  return settings.tiltOn && !testMode ? currentTilt(settings.facing) : { status: "off" };
}

// 자세 잡기·검증 화면의 안내 (기울기, 옆모습). 옆모습 값은 1초 평균으로 부드럽게 해서 깜빡이지 않게 한다
const sideAverage = new MovingAverage(1000);
function showSetupHints(m, t, tiltEl, sideEl) {
  const msg = testMode
    ? { text: "테스트 모드에서는 기울기 센서를 쓰지 않아요.", warn: false }
    : tiltMessage(t, settings.tiltOn);
  tiltEl.textContent = msg.text;
  tiltEl.className = `status small${msg.warn ? " bad" : ""}`;
  const now = performance.now();
  if (m.ok && m.sideRatio != null) sideAverage.add(now, m.sideRatio);
  const ratio = sideAverage.value(now);
  const notSide = ratio != null && ratio > SIDE_VIEW_LIMIT;
  sideEl.hidden = !notSide;
  if (notSide) {
    sideEl.textContent = `양쪽 어깨가 떨어져 보여요. 카메라가 정면 쪽으로 돌아가 있으면 ${TARGETS[target].sideWarn}. 카메라를 앉은 사람의 정확히 옆으로 옮겨 주세요.`;
  }
}

/** 귀·어깨가 보이는지, 어느 쪽을 재는지 한 문장으로 */
function detectStatus(m, okText) {
  if (m.ok) return `${okText} (재는 쪽: ${sideLabel(m.side)}${sideLock.locked ? ", 고정됨" : ", 정하는 중"})`;
  if (m.otherOk && sideLock.locked) {
    return `${sideLabel(sideLock.side)} ${m.reason}. 반대쪽은 잘 보여요. 돌아앉았다면 '재는 쪽 바꾸기'를 눌러 주세요.`;
  }
  return `${m.reason}. 카메라 위치를 조정해 주세요.`;
}

/**
 * 카메라 화면 위에 그린다: 가운데 수직 안내선(항상), 귀·어깨 점, 연결선, 어깨에서 올린 수직선
 */
function drawOverlay(m, landmarks, tilt) {
  const w = source.width();
  const h = source.height();
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = w;
    overlay.height = h;
  }
  const ctx = overlay.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  if (testMode && landmarks) drawFakeScene(ctx, landmarks, w, h);
  const s = Math.max(w, h) / 640;

  // 가운데 수직 안내선: 사람이 없어도 항상 보인다. 문틀과 나란한지 보고 폰을 맞춘다
  const guide = upFromTilt(tilt ?? 0);
  ctx.lineWidth = 2 * s;
  ctx.strokeStyle = "rgba(0, 229, 255, 0.85)";
  ctx.beginPath();
  ctx.moveTo(w / 2 - guide.x * h, h / 2 - guide.y * h);
  ctx.lineTo(w / 2 + guide.x * h, h / 2 + guide.y * h);
  ctx.stroke();

  if (!m.ok) return;
  if (m.eye) return drawHead(ctx, m, s);
  // 진짜 수직선 (기울기 보정을 하면 폰이 기운 만큼 기울어져 그려진다)
  const len = Math.hypot(m.ear.x - m.shoulder.x, m.ear.y - m.shoulder.y) * 1.2;
  ctx.lineWidth = 3 * s;
  ctx.setLineDash([10 * s, 7 * s]);
  ctx.strokeStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(m.shoulder.x, m.shoulder.y);
  ctx.lineTo(m.shoulder.x + m.up.x * len, m.shoulder.y + m.up.y * len);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 4 * s;
  ctx.strokeStyle = "#ffd400";
  ctx.beginPath();
  ctx.moveTo(m.shoulder.x, m.shoulder.y);
  ctx.lineTo(m.ear.x, m.ear.y);
  ctx.stroke();
  for (const p of [m.ear, m.shoulder]) drawDot(ctx, p, 8 * s);
}

/** 고개 숙임: 귀·눈 점, 귀→눈 선(노랑), 귀에서 얼굴 쪽으로 그은 진짜 수평선(흰 점선) */
function drawHead(ctx, m, s) {
  const right = { x: -m.up.y, y: m.up.x };
  const dir = (m.eye.x - m.ear.x) * right.x + (m.eye.y - m.ear.y) * right.y < 0 ? -1 : 1;
  const len = Math.hypot(m.eye.x - m.ear.x, m.eye.y - m.ear.y) * 1.8;
  ctx.lineWidth = 3 * s;
  ctx.setLineDash([6 * s, 4 * s]);
  ctx.strokeStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(m.ear.x, m.ear.y);
  ctx.lineTo(m.ear.x + dir * right.x * len, m.ear.y + dir * right.y * len);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 3 * s;
  ctx.strokeStyle = "#ffd400";
  ctx.beginPath();
  ctx.moveTo(m.ear.x, m.ear.y);
  ctx.lineTo(m.eye.x, m.eye.y);
  ctx.stroke();
  for (const p of [m.ear, m.eye]) drawDot(ctx, p, 5 * s);
}

function drawDot(ctx, p, r) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fillStyle = "#ffd400";
  ctx.fill();
  ctx.lineWidth = r * 0.35;
  ctx.strokeStyle = "#000";
  ctx.stroke();
}

function clearOverlay() {
  overlay.getContext("2d").clearRect(0, 0, overlay.width, overlay.height);
}

/**
 * 카메라와 자세 인식을 준비한다.
 * @param {HTMLElement} statusEl 진행 상황을 적을 곳
 * @returns {Promise<boolean>} 준비됐으면 true
 */
async function ensureCamera(statusEl) {
  const token = cameraToken;
  const say = (text, cls = "") => {
    statusEl.textContent = text;
    statusEl.className = `status ${cls}`;
  };
  try {
    if (testMode) {
      say("테스트 모드: 가짜 데이터를 써요.");
      fakeStart = performance.now();
      startLoop();
      return true;
    }
    if (!cameraIsOn()) {
      say("카메라를 여는 중… (권한을 물으면 '허용'을 눌러 주세요)");
      await startCamera(video, settings.facing);
      if (token !== cameraToken) { stopCamera(video); return false; }
    }
  } catch (err) {
    if (token === cameraToken) say(cameraErrorMessage(err), "bad");
    return false;
  }
  try {
    if (loadedModel() !== settings.model) {
      say(settings.model === "heavy"
        ? "정밀 자세 인식 프로그램을 불러오는 중… (약 30MB, 처음에는 시간이 좀 걸려요)"
        : "자세 인식 프로그램을 불러오는 중… (처음에는 몇 초 걸려요)");
    }
    await loadPose(settings.model);
  } catch {
    if (token === cameraToken) {
      say("자세 인식 프로그램을 내려받지 못했어요. 인터넷 연결을 확인하고 페이지를 새로 고쳐 주세요.", "bad");
    }
    return false;
  }
  if (token !== cameraToken) return false;
  say("준비됐어요.");
  startLoop();
  return true;
}

/** 전면 ↔ 후면 카메라 바꾸기 */
async function flipCamera(statusEl, afterReady) {
  if (testMode) return afterReady?.(); // 가짜 데이터에는 바꿀 카메라가 없다
  settings.facing = settings.facing === "user" ? "environment" : "user";
  store.save("settings", settings);
  syncFacingRadios();
  stopCamera(video);
  sideLock.reset();
  stage.classList.toggle("mirror", source.mirrored());
  if (await ensureCamera(statusEl)) afterReady?.();
}

function syncFacingRadios() {
  for (const r of document.querySelectorAll('input[name="facing"]')) r.checked = r.value === settings.facing;
}
for (const r of document.querySelectorAll('input[name="facing"]')) {
  r.addEventListener("change", () => {
    settings.facing = r.value;
    store.save("settings", settings);
  });
}
syncFacingRadios();

// 정확도 설정: 기울기 보정, 자세 인식 모델
$("opt-tilt").checked = settings.tiltOn;
$("opt-tilt").addEventListener("change", () => {
  settings.tiltOn = $("opt-tilt").checked;
  store.save("settings", settings);
  if (settings.tiltOn) startTilt(); // 아이폰은 이 순간(터치)에만 센서 권한을 물을 수 있다
});
for (const r of document.querySelectorAll('input[name="model"]')) {
  r.checked = r.value === settings.model;
  r.addEventListener("change", () => {
    settings.model = r.value;
    store.save("settings", settings);
  });
}

// 화면 꺼짐 방지 (Wake Lock). 지원하는 브라우저에서만 동작한다.
let wakeLock = null;
let wakeWanted = false;
async function wakeOn() {
  wakeWanted = true;
  try {
    if ("wakeLock" in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    // 지원하지 않거나 거절됨 — 그냥 진행한다
  }
}
function wakeOff() {
  wakeWanted = false;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (wakeWanted) wakeOn(); // 다른 앱에 다녀오면 풀리므로 다시 건다
  if (cameraIsOn()) video.play().catch(() => {});
});

// 알림 소리: 짧고(0.35초) 작게. 브라우저는 버튼을 누른 순간에만 소리를 켤 수 있게 해 준다
let audioCtx = null;
function prepareSound() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume?.();
  } catch {
    audioCtx = null;
  }
}
function beep() {
  if (!audioCtx) return;
  try {
    audioCtx.resume?.(); // 다른 앱에 다녀오면 소리가 멈춰 있을 수 있다
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.35);
  } catch {
    // 소리를 못 내도 측정은 계속한다
  }
}

// ---------------- 자세 잡기 화면 (측정 직전) ----------------

let prepOnStart = null;

async function openPrep({ title, instruction, onStart, keepSide = false, measure = "neck" }) {
  if (settings.tiltOn && !testMode) startTilt(); // 버튼을 누른 순간에 불러야 아이폰이 권한을 물을 수 있다
  prepOnStart = onStart;
  setTarget(measure);
  if (!keepSide) sideLock.reset();
  $("prep-parts").textContent = TARGETS[measure].parts;
  $("prep-tilt").textContent = "";
  $("prep-side").hidden = true;
  $("prep-title").textContent = title;
  $("prep-instruction").textContent = instruction ?? "";
  $("prep-instruction").hidden = !instruction;
  $("prep-start").disabled = true;
  show("prep");
  if (await ensureCamera($("prep-status"))) watchPrep();
}

function watchPrep() {
  $("prep-start").disabled = false;
  const status = $("prep-status");
  frameHandler = (m, now, t) => {
    status.textContent = detectStatus(m, `${TARGETS[target].partsIs} 인식됐어요. 시작해도 좋아요.`);
    status.className = `status ${m.ok ? "ok" : "bad"}`;
    showSetupHints(m, t, $("prep-tilt"), $("prep-side"));
  };
}

$("prep-start").addEventListener("click", () => prepOnStart?.());
$("prep-side-flip").addEventListener("click", () => sideLock.flip());
$("prep-flip").addEventListener("click", () => {
  $("prep-start").disabled = true;
  flipCamera($("prep-status"), watchPrep);
});

// ---------------- 측정 ----------------

/**
 * 측정을 진행한다. 실험 측정과 각도 추천이 같이 쓴다.
 * 화면에는 "측정 중"과 남은 시간만 보여 준다 (참여자에게 각도가 피드백으로 가지 않게).
 * @param {{durationSec:number, threshold:number, alertOn:boolean, label?:string,
 *          onSave?:(result:object)=>void}} opt onSave: 5초마다, 그리고 화면을 떠날 때 불린다 (중간 저장)
 * @returns {Promise<{records:Array, stats:object, startedAt:string, tiltMode:string, resolution:string, model:string, side:string}>}
 *   records의 한 줄 = [경과 시간(초), 목 각도 또는 null, 측정 가능 1/0, 기준 초과 1/0, 알림 1/0, 카메라 기울기 또는 null]
 */
function runMeasurement(opt) {
  return new Promise((resolve) => {
    const startedAt = localStamp();
    const startMs = Date.now();
    const records = [];
    const average = new MovingAverage(1000);                 // 최근 1초 평균
    const tracker = new SlouchTracker(opt.threshold, opt.alertOn);
    const newBucket = () => ({ frames: 0, angles: [], tilts: [], alert: false });
    let bucket = newBucket();                                // 지금 1초 동안 모은 프레임
    const tiltSeen = {};                                     // 기울기 상태별 프레임 수 (보정을 했는지 기록용)

    $("m-label").textContent = opt.label ?? "";
    $("m-remaining").textContent = mmss(opt.durationSec);
    setAlert(false);
    show("measuring");
    wakeOn();

    // 프레임마다(약 0.1초마다): 값 모으기 + 숙임·알림 판정
    frameHandler = (m, now, t) => {
      bucket.frames += 1;
      tiltSeen[t.status] = (tiltSeen[t.status] ?? 0) + 1;
      if (t.status === "on") bucket.tilts.push(t.tilt);
      if (m.ok) {
        bucket.angles.push(m.angle);
        average.add(now, m.angle);
      }
      // 최근 1초에 잰 값이 하나도 없으면 null(측정 불가)
      const { showing, ring } = tracker.update(now, average.value(now));
      setAlert(showing);
      if (ring) beep();
      if (showing) bucket.alert = true;
    };

    // 1초가 지날 때마다 기록 한 줄을 남긴다 (프레임 수가 아니라 실제 시각으로 센다)
    function closeSecond() {
      // 그 1초 동안 본 프레임의 절반 이상에서 귀·어깨가 보였을 때만 "측정 가능"
      const n = bucket.angles.length;
      const valid = n > 0 && n * 2 >= bucket.frames;
      const angle = valid ? round1(bucket.angles.reduce((sum, v) => sum + v, 0) / n) : null; // 그 1초의 평균
      const over = valid && angle > opt.threshold;
      const tilt = bucket.tilts.length ? round1(median(bucket.tilts)) : null;
      records.push([records.length + 1, angle, valid ? 1 : 0, over ? 1 : 0, bucket.alert ? 1 : 0, tilt]);
      bucket = newBucket();
    }

    const resultSoFar = () => ({
      records,
      stats: tracker.stats(),
      startedAt,
      tiltMode: tiltModeOf(tiltSeen),
      resolution: `${source.width()}×${source.height()}`,
      model: testMode ? "가짜 데이터" : MODELS[loadedModel()]?.label ?? "",
      side: sideLock.side,
    });

    let savedAt = 0;
    const saveNow = () => {
      if (!records.length) return;
      savedAt = records.length;
      opt.onSave?.(resultSoFar());
    };

    const timer = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startMs) / 1000);
      while (records.length < Math.min(elapsed, opt.durationSec)) closeSecond();
      $("m-remaining").textContent = mmss(Math.max(0, opt.durationSec - records.length));
      if (records.length >= opt.durationSec) return finish(); // 정해진 시간이 되면 자동 종료
      if (records.length - savedAt >= SAVE_EVERY_SEC) saveNow();
    }, 200);

    function finish() {
      clearInterval(timer);
      frameHandler = null;
      measuring = null;
      setAlert(false);
      wakeOff();
      resolve(resultSoFar());
    }
    measuring = { finish, saveNow };
  });
}

const SAVE_EVERY_SEC = 5; // 측정 중 중간 저장 간격
// 다른 앱으로 가거나 창을 닫는 순간에도 바로 저장한다
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") measuring?.saveNow();
});
window.addEventListener("pagehide", () => measuring?.saveNow());

/** 측정 동안 기울기 보정을 어떻게 했는지 한 단어로 (CSV 기록용) */
function tiltModeOf(seen) {
  if (testMode) return "off";
  const kinds = Object.keys(seen);
  if (!kinds.length) return settings.tiltOn ? "none" : "off";
  if (kinds.length === 1) return kinds[0] === "waiting" ? "none" : kinds[0];
  return seen.on ? "mixed" : kinds.sort((a, b) => seen[b] - seen[a])[0];
}

// ---------------- 기준 재기 (10초): 바른 자세 또는 정면 ----------------

const BASELINE_SEC = 10;
let baselineControl = null; // 실패 화면의 버튼들이 부를 함수들

/**
 * 바르게 앉은 자세(목 각도) 또는 정면을 보는 자세(머리 각도)를 10초 동안 재서 그 평균을 돌려준다.
 * @returns {Promise<{angle:number} | {back:true}>} back = 카메라를 다시 맞추러 가기
 */
function runBaseline() {
  return new Promise((resolve) => {
    let timer = null;
    const done = (result) => {
      clearInterval(timer);
      frameHandler = null;
      baselineControl = null;
      resolve(result);
    };
    const begin = () => {
      const angles = [];
      let frames = 0;
      const startMs = Date.now();
      $("b-fail").hidden = true;
      $("b-remaining").textContent = BASELINE_SEC;
      $("b-detect").textContent = "";
      frameHandler = (m) => {
        frames += 1;
        if (m.ok) angles.push(m.angle);
        $("b-detect").textContent = m.ok ? "자세 인식 중" : `측정 불가 — ${m.reason}`;
      };
      timer = setInterval(() => {
        const elapsed = (Date.now() - startMs) / 1000;
        $("b-remaining").textContent = Math.max(0, Math.ceil(BASELINE_SEC - elapsed));
        if (elapsed < BASELINE_SEC) return;
        clearInterval(timer);
        frameHandler = null;
        // 프레임의 절반 이상에서 보였고, 10프레임(약 1초) 이상 모였을 때만 믿는다
        if (angles.length >= 10 && angles.length * 2 >= frames) {
          return done({ angle: round1(angles.reduce((sum, v) => sum + v, 0) / angles.length) });
        }
        const seen = frames ? Math.round((angles.length / frames) * 100) : 0;
        $("b-fail-text").textContent = `${TARGETS[target].partsIs} 잘 보이지 않아서(측정 가능 ${seen}%) 기준을 재지 못했어요. 카메라 위치를 확인하고 다시 재 주세요.`;
        $("b-fail").hidden = false;
      }, 200);
    };
    const head = target === "head";
    $("b-title").textContent = head ? "정면 기준 재기" : "바른 자세 재기";
    $("b-guide").textContent = head ? "고개를 들고 정면을 똑바로 바라봐 주세요" : "허리를 펴고 앉아 앞(먼 곳)을 바라봐 주세요";
    baselineControl = { retry: begin, back: () => done({ back: true }) };
    show("baseline");
    wakeOn();
    begin();
  });
}
$("b-retry").addEventListener("click", () => baselineControl?.retry());
$("b-back").addEventListener("click", () => baselineControl?.back());

function setAlert(on) {
  document.body.classList.toggle("alerting", on);
  $("m-alert").hidden = !on;
}

$("m-stop").addEventListener("click", () => {
  if (measuring && window.confirm("측정을 지금 끝낼까요? 지금까지의 기록은 저장돼요.")) measuring?.finish();
});

/** 세션을 저장한다. 같은 id가 있으면 바꾸고, 없으면 목록 맨 앞에 넣는다. @returns {boolean} 브라우저에 저장됐는가 */
function saveSession(session) {
  const list = getSessions();
  const at = list.findIndex((x) => x.id === session.id);
  return saveList("sessions", at < 0 ? [session, ...list] : list.map((x, i) => (i === at ? session : x)));
}

// ---------------- 실험 측정: 설정 ----------------

const checkedValue = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
/** 참여자 코드. "a"와 "A"를 다른 사람으로 보지 않게 대문자로 맞춘다 */
const codeInput = () => $("s-code").value.trim().toUpperCase();

/** 참여자별 바른 자세 각도와 추가 각도: { A: {upright, extra, measuredAt} } */
const getPeople = () => store.load(keyOf("people"), {});
const personOf = (code) => (Object.hasOwn(getPeople(), code) ? getPeople()[code] : null);
const savePerson = (code, person) => store.save(keyOf("people"), { ...getPeople(), [code]: person });
/** 새 방식(숙임 기준을 쓰는)의 측정만. 1단계 전의 예전 기록은 뺀다 */
const newSessions = () => getSessions().filter((s) => s.stats != null);
const experimentsOf = (code) => newSessions().filter((s) => s.code === code);

/** 입력한 참여자에 맞춰 "바른 자세" 칸과 측정 번호를 바꾼다 */
function syncPerson() {
  const code = codeInput();
  const person = code ? personOf(code) : null;
  const done = experimentsOf(code).length;
  $("s-redo-box").hidden = !person;
  if (!person) $("s-redo").checked = false;
  const fresh = !person || $("s-redo").checked;
  $("s-extra").disabled = !fresh;
  if (person && !fresh) $("s-extra").value = person.extra;
  $("s-person").textContent = !person
    ? "처음 측정하는 참여자는 시작하기 전에 바른 자세를 10초 재요. 숙임 기준 = 바른 자세 각도 + 추가 각도예요."
    : fresh
      ? "시작하기 전에 바른 자세를 다시 재서 새 기준을 만들어요."
      : `저장된 바른 자세 ${person.upright}° + 추가 ${person.extra}° = 숙임 기준 ${slouchThreshold(person.upright, person.extra)}°. ${code}의 모든 측정에 이 기준을 써요.`;
  $("s-redo-warn").hidden = !($("s-redo").checked && done);
  $("s-redo-warn").textContent = `기준이 바뀌면 ${code}의 이전 측정 ${done}개와 비교할 수 없어요. 카메라를 잘못 맞췄을 때처럼 꼭 필요할 때만 다시 재고, 이전 측정도 다시 해 주세요.`;
}
function syncRound() {
  $("s-round").value = nextRound(getSessions(), codeInput());
}
function syncChoices() {
  const stand = checkedValue("s-book") === "stand";
  $("s-stand-box").hidden = !stand;
  $("s-stand").required = stand;
  $("s-stand").disabled = !stand; // 숨긴 칸 때문에 시작이 막히지 않게
  const on = checkedValue("s-alert") === "on";
  $("s-sound-box").hidden = !on;
  $("s-alert-hint").textContent = on
    ? "숙임 기준을 5초 넘게 넘으면 짧고 작은 소리와 화면으로 알려요. 다시 울리기까지 최소 15초예요. 각도는 보여 주지 않아요."
    : "측정만 해요. 참여자에게는 '측정 중'과 남은 시간만 보이고, 숙임 횟수는 똑같이 기록해요.";
}
$("s-code").addEventListener("input", () => { $("s-redo").checked = false; $("s-extra").value = DEFAULT_EXTRA_DEG; syncPerson(); syncRound(); });
$("s-redo").addEventListener("change", syncPerson);
for (const radio of document.querySelectorAll('input[name="s-book"], input[name="s-alert"]')) radio.addEventListener("change", syncChoices);
$("s-sound-test").addEventListener("click", () => { prepareSound(); beep(); });

function openExperimentSetup() {
  $("s-redo").checked = false;
  syncPerson();
  syncRound();
  syncChoices();
  show("session-setup");
}

$("form-session").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = codeInput();
  if (!code) return;
  const cfg = {
    id: newId(),
    code,
    standAngle: checkedValue("s-book") === "stand" ? numberFrom("s-stand") : null,
    alertOn: checkedValue("s-alert") === "on",
    round: numberFrom("s-round"),
    plannedSec: Math.max(1, Math.round(numberFrom("s-minutes") * 60)),
    extra: numberFrom("s-extra"),
    measureUpright: !personOf(code) || $("s-redo").checked,
  };
  prepareExperiment(cfg);
});

// ---------------- 실험 측정: 진행 ----------------

function prepareExperiment(cfg) {
  openPrep({
    title: "카메라 맞추기",
    instruction: cfg.standAngle == null ? "책을 책상에 평평하게 놓아 주세요" : `독서대를 ${cfg.standAngle}°로 맞춰 주세요`,
    onStart: () => runExperiment(cfg),
  });
}

async function runExperiment(cfg) {
  if (cfg.alertOn) prepareSound(); // 버튼을 누른 순간에 불러야 소리가 난다
  if (cfg.measureUpright) {
    const result = await runBaseline();
    if (result.back) {
      wakeOff();
      return prepareExperiment(cfg);
    }
    savePerson(cfg.code, { upright: result.angle, extra: cfg.extra, measuredAt: localStamp() });
  }
  const { upright, extra } = personOf(cfg.code);
  const threshold = slouchThreshold(upright, extra);

  /** 지금까지의 결과로 저장할 기록을 만든다 */
  const toSession = (result) => ({
    id: cfg.id, kind: "exp", code: cfg.code, standAngle: cfg.standAngle, alertOn: cfg.alertOn, round: cfg.round,
    startedAt: result.startedAt, plannedSec: cfg.plannedSec, upright, extra, threshold,
    ...measureInfo(result),
    stats: result.stats,
    summary: summarizeExperiment(result.records, result.stats),
    discomfort: null,
    records: result.records,
  });

  const result = await runMeasurement({
    durationSec: cfg.plannedSec,
    threshold,
    alertOn: cfg.alertOn,
    onSave: (soFar) => store.save(keyOf("draft"), toSession(soFar)),
  });
  if (!result.records.length) return show("home"); // 1초도 안 돼 끝냈으면 저장하지 않는다

  const session = toSession(result);
  const saved = saveSession(session); // 불편함 점수를 넣기 전에 먼저 저장한다
  if (saved) store.save(keyOf("draft"), null);
  askDiscomfort(session, (scored) => showSummary(scored, saved));
}

/**
 * 측정 중에 앱이 닫혔으면 중간 저장본이 남아 있다 → 기록 목록으로 옮긴다.
 * @returns {Array} 되살린 기록들
 */
function recoverDrafts() {
  const found = [];
  const places = ["", "test."].flatMap((p) => [[`${p}draft`, `${p}sessions`], [`${p}headDraft`, `${p}heads`]]);
  for (const [draftKey, listKey] of places) {
    const draft = store.load(draftKey, null);
    if (!draft?.records?.length) continue;
    const list = store.load(listKey, []);
    // 이미 저장된 측정이면(끝난 뒤 닫힌 경우) 또 넣지 않는다
    if (!list.some((s) => s.id === draft.id)) {
      const session = { ...draft, interrupted: true };
      if (!store.save(listKey, [session, ...list])) continue;
      found.push(session);
    }
    store.save(draftKey, null);
  }
  return found;
}

// ---------------- 불편함 점수 ----------------

let discomfortState = null; // { session, score, next }

function askDiscomfort(session, next) {
  discomfortState = { session, score: null, next };
  $("d-title").textContent = `${session.code} · ${bookLabel(session)} · ${alertLabel(session)}`;
  $("d-next").disabled = true;
  for (const b of $("d-scores").querySelectorAll("button")) b.setAttribute("aria-checked", "false");
  show("discomfort");
}
for (const b of $("d-scores").querySelectorAll("button")) {
  b.setAttribute("role", "radio");
  b.addEventListener("click", () => {
    discomfortState.score = Number(b.dataset.score);
    for (const other of $("d-scores").querySelectorAll("button")) other.setAttribute("aria-checked", String(other === b));
    $("d-next").disabled = false;
  });
}
$("d-next").addEventListener("click", () => {
  const { session, score, next } = discomfortState;
  const scored = { ...session, discomfort: score };
  saveSession(scored);
  next(scored);
});

/** 측정 방법 정보 (CSV에 남겨서 나중에 어떻게 쟀는지 알 수 있게) */
function measureInfo(result) {
  return {
    ...testMark(), side: result.side,
    tiltMode: result.tiltMode, model: result.model, resolution: result.resolution, secondStat: "mean",
  };
}

function tile(label, value, unit = "", sub = "") {
  const valueEl = el("div", { class: "value", text: value });
  if (unit) valueEl.append(el("small", { text: unit }));
  return el("div", { class: "tile" }, [
    el("div", { class: "label", text: label }),
    valueEl,
    sub ? el("div", { class: "sub", text: sub }) : null,
  ]);
}

let summarySession = null;
function showSummary(session, saved) {
  summarySession = session;
  const m = session.summary;
  $("sum-title").textContent =
    `${session.code} · ${bookLabel(session)} · ${session.kind === "stand" ? "각도 추천" : alertLabel(session)} · ${session.round}번째 · ${session.startedAt}`;
  $("sum-tiles").replaceChildren(
    tile("평균 목 각도", m.meanAngle ?? "–", m.meanAngle == null ? "" : "°"),
    tile("기준을 넘은 시간", m.overPct ?? "–", m.overPct == null ? "" : "%", `숙임 기준 ${session.threshold}° (바른 자세 ${session.upright}° + ${session.extra}°)`),
    tile("5초 넘게 숙인 횟수", m.slouchCount, "회"),
    session.alertOn
      ? tile("알림 뒤 고치기까지", m.meanFixSec ?? "–", m.meanFixSec == null ? "" : "초", `평균 · 알림 ${m.alertCount}회 중 ${m.fixedCount}회 고침`)
      : tile("알림 뒤 고치기까지", "–", "", "알림 없음"),
    tile("유효 데이터 비율", m.validPct, "%", `전체 ${mmss(m.totalSec)}`),
    tile("목·어깨 불편함", session.discomfort ?? "–", session.discomfort == null ? "" : "점", "1 편함 ~ 5 매우 불편"),
  );
  const notes = [];
  if (m.retry) {
    notes.push(`다시 측정 권장: 유효 데이터가 ${RETRY_PCT}%보다 적어요. 귀와 어깨가 잘 보이게 카메라를 맞추고 다시 재 주세요.`);
  }
  if (!saved) notes.push("이 브라우저에 기록을 저장하지 못했어요. 지금 CSV를 내려받아 주세요.");
  $("sum-note").textContent = notes.join(" ");
  $("sum-note").hidden = !notes.length;
  show("summary");
}

/** 파일 이름 앞머리. 가짜 기록은 파일 이름만 봐도 알 수 있게 한다 */
const filePrefix = (x) => (x?.test ? "테스트_자세" : "자세");

function downloadSession(s) {
  if (s.stats) {
    const name = fileSafe(s.code, bookLabel(s).replace(/[ °]/g, ""), s.kind === "stand" ? "각도추천" : alertLabel(s).replace(" ", ""), `${s.round}번째`);
    return download(`${filePrefix(s)}_${name}_${stampForFile(s.startedAt)}.csv`, experimentCsv(s));
  }
  download(`${filePrefix(s)}_${fileSafe(s.code, s.condition)}_${stampForFile(s.startedAt)}.csv`, sessionCsv(s));
}
$("sum-csv").addEventListener("click", () => summarySession && downloadSession(summarySession));

// ---------------- 고개 숙임 측정 ----------------

/** 참여자별 정면 기준: { P1: {base, measuredAt} } */
const getHeadPeople = () => store.load(keyOf("headPeople"), {});
const headPersonOf = (code) => (Object.hasOwn(getHeadPeople(), code) ? getHeadPeople()[code] : null);
const headCode = () => $("g-code").value.trim().toUpperCase();
const signedDeg = (v) => (v == null ? "–" : `${signed(v)}°`);

function saveHead(session) {
  const list = getHeads();
  const at = list.findIndex((x) => x.id === session.id);
  return saveList("heads", at < 0 ? [session, ...list] : list.map((x, i) => (i === at ? session : x)));
}

function syncHeadPerson() {
  const code = headCode();
  const person = code ? headPersonOf(code) : null;
  const mine = getHeads().filter((s) => s.code === code);
  const done = CONDITIONS.filter((c) => mine.some((s) => s.condition === c));
  $("g-redo-box").hidden = !person;
  if (!person) $("g-redo").checked = false;
  $("g-person").textContent = !person
    ? "처음 측정하는 참여자는 시작하기 전에 정면을 보는 자세를 10초 재요. 이 값이 그 참여자의 기준이 돼요."
    : `저장된 정면 기준 ${person.base}°를 ${code}의 모든 조건에 써요.${done.length ? ` 이미 잰 조건: ${done.join(", ")}` : ""}`;
  $("g-redo-warn").hidden = !($("g-redo").checked && mine.length);
  $("g-redo-warn").textContent = `기준이 바뀌면 ${code}의 이전 측정 ${mine.length}개와 비교하기 어려워요. 꼭 필요할 때만 다시 재 주세요.`;
}
$("g-code").addEventListener("input", () => { $("g-redo").checked = false; syncHeadPerson(); });
$("g-redo").addEventListener("change", syncHeadPerson);

function openHeadSetup() {
  $("g-redo").checked = false;
  syncHeadPerson();
  show("head-setup");
}

$("form-head").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = headCode();
  if (!code) return;
  prepareHead({ id: newId(), code, condition: checkedValue("g-cond"), measureBase: !headPersonOf(code) || $("g-redo").checked });
});

function prepareHead(cfg) {
  openPrep({
    title: "카메라 맞추기",
    instruction: `${cfg.code} · 조건 ${cfg.condition}${cfg.measureBase ? " · 먼저 정면을 10초 봐요" : ""}`,
    measure: "head",
    onStart: () => runHead(cfg),
  });
}

async function runHead(cfg) {
  if (cfg.measureBase) {
    const result = await runBaseline();
    if (result.back) {
      wakeOff();
      return prepareHead(cfg);
    }
    store.save(keyOf("headPeople"), { ...getHeadPeople(), [cfg.code]: { base: result.angle, measuredAt: localStamp() } });
    // 기준을 잰 직후 바로 시작하면 자세를 바꾸는 동안이 기록되므로, 준비할 시간을 준다
    await waitForReady(cfg);
  }
  const { base } = headPersonOf(cfg.code);
  const toSession = (result) => {
    // 측정기가 준 [초, 각도, 가능, 초과, 알림, 기울기]에서 필요한 것만 남기고 변화량을 더한다
    const records = result.records.map(([t, angle, valid, , , tilt]) => [t, angle, angle == null ? null : round1(angle - base), valid, tilt]);
    return {
      id: cfg.id, kind: "head", code: cfg.code, condition: cfg.condition, startedAt: result.startedAt, plannedSec: HEAD_SEC, base,
      ...measureInfo(result), summary: summarizeHead(records, base), comfort: null, records,
    };
  };
  const result = await runMeasurement({
    durationSec: HEAD_SEC,
    threshold: Infinity, // 숙임 기준과 알림을 쓰지 않는다
    alertOn: false,
    label: `조건 ${cfg.condition}`,
    onSave: (soFar) => store.save(keyOf("headDraft"), toSession(soFar)),
  });
  if (!result.records.length) return show("home");
  const session = toSession(result);
  const saved = saveHead(session); // 점수를 넣기 전에 먼저 저장한다
  if (saved) store.save(keyOf("headDraft"), null);
  askComfort(session, (scored) => showHead(scored, saved));
}

/** 기준을 잰 뒤 조건에 맞는 자세를 잡고 "측정 시작"을 누를 때까지 기다린다 */
function waitForReady(cfg) {
  return new Promise((resolve) => {
    openPrep({
      title: "이제 측정할 차례예요",
      instruction: `조건 ${cfg.condition}에 맞게 준비하고 시작을 누르세요`,
      measure: "head",
      keepSide: true, // 기준을 잰 쪽 그대로 잰다
      onStart: resolve,
    });
  });
}

let comfortState = null; // { session, score, next }
function askComfort(session, next) {
  comfortState = { session, score: null, next };
  $("e-title").textContent = `${session.code} · 조건 ${session.condition}`;
  $("e-next").disabled = true;
  for (const b of $("e-scores").querySelectorAll("button")) b.setAttribute("aria-checked", "false");
  show("head-score");
}
for (const b of $("e-scores").querySelectorAll("button")) {
  b.setAttribute("role", "radio");
  b.addEventListener("click", () => {
    comfortState.score = Number(b.dataset.score);
    for (const other of $("e-scores").querySelectorAll("button")) other.setAttribute("aria-checked", String(other === b));
    $("e-next").disabled = false;
  });
}
$("e-next").addEventListener("click", () => {
  const { session, score, next } = comfortState;
  const scored = { ...session, comfort: score };
  saveHead(scored);
  next(scored);
});

let shownHead = null;
function showHead(session, saved = true) {
  shownHead = session;
  const m = session.summary;
  $("q-title").textContent = `${session.code} · 조건 ${session.condition} · ${session.startedAt}`;
  $("q-tiles").replaceChildren(
    tile("고개 숙임 (세 시점 평균)", m.meanDelta == null ? "–" : signed(m.meanDelta), m.meanDelta == null ? "" : "°", "정면을 볼 때보다"),
    tile("편안함", session.comfort ?? "–", session.comfort == null ? "" : "점", "1 매우 불편 ~ 5 매우 편함"),
    tile("정면 기준", session.base, "°", "머리 각도"),
    tile("유효 데이터 비율", m.validPct, "%", `전체 ${mmss(m.totalSec)}`),
  );
  const row = (cells, cls = "") => el("tr", { class: cls }, cells.map((text) => el("td", { text })));
  $("q-body").replaceChildren(
    ...m.points.map((p) => row([`${p.minute}분`, deg(p.angle), signedDeg(p.delta)])),
    row(["세 값의 평균", "", signedDeg(m.meanDelta)], "total"),
  );
  const notes = [];
  if (m.points.some((p) => p.delta == null)) notes.push("값이 빈 시점은 앞뒤 5초를 끝까지 재지 못했거나 귀·눈이 절반도 안 보였어요. 그래서 평균도 내지 않았어요.");
  if (m.retry) notes.push("다시 측정 권장: 귀와 눈이 잘 보이게 카메라를 맞추고 다시 재 주세요.");
  if (!saved) notes.push("이 브라우저에 기록을 저장하지 못했어요. 지금 CSV를 내려받아 주세요.");
  $("q-note").textContent = notes.join(" ");
  $("q-note").hidden = !notes.length;
  show("head-result");
}
function downloadHead(s) {
  download(`${filePrefix(s)}_고개숙임_${fileSafe(s.code, `조건${s.condition}`)}_${stampForFile(s.startedAt)}.csv`, headCsv(s));
}
$("q-csv").addEventListener("click", () => shownHead && downloadHead(shownHead));

/** 기록 보기의 고개 숙임 목록 */
function renderHeads() {
  const list = getHeads();
  $("h-heads").replaceChildren(
    ...list.map((s) => el("li", {}, [
      el("div", {}, [
        `${s.code} · 조건 ${s.condition}`, testTag(s),
        s.interrupted ? el("span", { class: "tag", text: "중간에 끊김" }) : null,
        s.summary.retry ? el("span", { class: "tag", text: "다시 측정 권장" }) : null,
      ]),
      el("div", {
        class: "meta",
        text: `${s.startedAt} · 1·2·3분 ${s.summary.points.map((p) => signedDeg(p.delta)).join(", ")} · 평균 ${signedDeg(s.summary.meanDelta)} · 편안함 ${s.comfort ?? "–"}`,
      }),
      el("div", { class: "row" }, [
        el("button", { class: "btn small", type: "button", text: "결과 보기", onclick: () => showHead(s) }),
        s.comfort == null && el("button", { class: "btn small", type: "button", text: "편안함 점수 넣기", onclick: () => askComfort(s, () => openHistory()) }),
        el("button", { class: "btn small", type: "button", text: "CSV", onclick: () => downloadHead(s) }),
        el("button", {
          class: "btn small danger", type: "button", text: "지우기",
          onclick: () => {
            if (!window.confirm("이 기록을 지울까요?")) return;
            saveList("heads", getHeads().filter((x) => x.id !== s.id));
            openHistory();
          },
        }),
      ]),
    ])),
  );
  if (!list.length) $("h-heads").append(el("li", { class: "empty", text: "아직 고개 숙임 측정이 없어요." }));
  $("h-heads-csv").hidden = !list.length;
}
$("h-heads-csv").addEventListener("click", () => {
  download(`${filePrefix(testMark())}_고개숙임_전체요약_${stampForFile(localStamp())}.csv`, headSummaryCsv(getHeads().reverse()));
});

// ---------------- 정확도 검증 ----------------

const freeze = $("freeze");

function clearFreeze() {
  // 멈춘 화면(사진)은 메모리에만 있다가 여기서 지워진다
  freeze.width = 0;
  freeze.height = 0;
  freeze.hidden = true;
  $("v-resume").hidden = true;
}

async function openVerify() {
  if (settings.tiltOn && !testMode) startTilt(); // 버튼을 누른 순간에 불러야 아이폰이 권한을 물을 수 있다
  $("v-tilt").textContent = "";
  $("v-side").hidden = true;
  setTarget("neck");
  sideLock.reset();
  setLiveAngle(null);
  show("verify");
  renderVerify();
  $("v-shot").disabled = true;
  if (await ensureCamera($("v-status"))) watchVerify();
}

/** 실시간 각도 (최근 1초 이동평균). 잴 수 없으면 "측정 불가" */
function setLiveAngle(angle) {
  $("live-angle").textContent = angle == null ? "측정 불가" : `목 각도 ${Math.round(angle)}°`;
}

function watchVerify() {
  $("v-shot").disabled = false;
  const status = $("v-status");
  const average = new MovingAverage(1000);
  let side = null;
  frameHandler = (m, now, t) => {
    if (m.ok) {
      if (m.side !== side) average.clear(); // 재는 쪽을 바꾸면 예전 쪽의 값은 버린다
      side = m.side;
      average.add(now, m.angle);
    }
    setLiveAngle(m.ok ? average.value(now) : null);
    status.textContent = detectStatus(m, "귀와 어깨가 보여요. 버튼을 눌러 재 보세요.");
    status.className = `status ${m.ok ? "ok" : "bad"}`;
    showSetupHints(m, t, $("v-tilt"), $("v-side"));
  };
}

$("v-side-flip").addEventListener("click", () => {
  resumeVerify();
  sideLock.flip();
});
$("v-flip").addEventListener("click", () => {
  resumeVerify();
  $("v-shot").disabled = true;
  flipCamera($("v-status"), watchVerify);
});

$("v-shot").addEventListener("click", () => {
  if (!source.ready()) return;
  loopPaused = true;
  frameHandler = null;
  const w = source.width();
  const h = source.height();

  // 1) 지금 장면을 그대로 복사해 둔다 (이 사진으로 각도를 잰다 → 그림과 숫자가 정확히 같은 순간)
  const shot = document.createElement("canvas");
  shot.width = w;
  shot.height = h;
  const fake = testMode ? source.landmarks() : null;
  if (fake) drawFakeScene(shot.getContext("2d"), fake, w, h);
  else shot.getContext("2d").drawImage(video, 0, 0, w, h);

  const t = readTilt();
  const tilt = t.status === "on" ? t.tilt : null;
  let m;
  try {
    m = measureNeck(fake ?? detect(shot), w, h, tilt, sideLock.side);
  } catch {
    m = { ok: false, reason: "인식 중 오류가 났어요" };
  }

  // 2) 멈춘 화면에 그린다. 전면 카메라는 미리보기처럼 좌우를 뒤집어 보여 준다(각도는 그대로다).
  const mirror = source.mirrored();
  const flipX = (p) => (mirror ? { x: w - p.x, y: p.y } : p);
  const flipDir = (d) => (mirror ? { x: -d.x, y: d.y } : d);
  freeze.width = w;
  freeze.height = h;
  const ctx = freeze.getContext("2d");
  ctx.save();
  if (mirror) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(shot, 0, 0);
  ctx.restore();

  const status = $("v-status");
  if (m.ok) {
    const angle = round1(m.angle);
    drawVerifyMarks(ctx, flipX(m.ear), flipX(m.shoulder), flipDir(m.up), angle, w, h);
    const entries = [
      ...getVerify(),
      { id: newId(), time: localStamp(), appAngle: angle, manual: null, tilt: round1(tilt), side: m.side, ...testMark() },
    ];
    saveList("verify", entries);
    renderVerify();
    status.textContent = `앱이 잰 각도: ${angle}° — 각도기로 잰 값을 아래 ${entries.length}번 칸에 적어 주세요.`;
    status.className = "status ok";
  } else {
    status.textContent = `측정 불가 — ${m.reason}. '다시 찍기'를 눌러 주세요.`;
    status.className = "status bad";
  }

  stage.hidden = true;
  freeze.hidden = false;
  $("v-resume").hidden = false;
  $("v-shot").disabled = true;
});

/**
 * 멈춘 화면에 귀·어깨 점, 연결선, 수직 기준선, 각도 호, 각도 값을 그린다
 * @param {{x:number,y:number}} upDir 진짜 위쪽 방향 (기울기 보정을 하면 기울어져 있다)
 */
function drawVerifyMarks(ctx, ear, shoulder, upDir, angle, w, h) {
  const s = Math.max(w, h) / 640;
  const len = Math.hypot(ear.x - shoulder.x, ear.y - shoulder.y);
  const reach = Math.max(len * 1.25, 60 * s);

  // 수직 기준선: 어깨에서 진짜 위쪽으로 (흰 점선)
  ctx.lineWidth = 3 * s;
  ctx.setLineDash([10 * s, 7 * s]);
  ctx.strokeStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(shoulder.x + upDir.x * reach, shoulder.y + upDir.y * reach);
  ctx.stroke();
  ctx.setLineDash([]);

  // 어깨 → 귀 선 (노란 실선, 조금 더 길게 그려 각도기를 대기 쉽게)
  const ux = (ear.x - shoulder.x) / (len || 1);
  const uy = (ear.y - shoulder.y) / (len || 1);
  ctx.strokeStyle = "#ffd400";
  ctx.lineWidth = 4 * s;
  ctx.beginPath();
  ctx.moveTo(shoulder.x, shoulder.y);
  ctx.lineTo(shoulder.x + ux * reach, shoulder.y + uy * reach);
  ctx.stroke();

  // 두 선 사이의 각도 호
  const up = Math.atan2(upDir.y, upDir.x);
  const toEar = Math.atan2(uy, ux);
  // 두 방향 사이의 짧은 쪽으로 호를 그린다
  const turn = Math.atan2(Math.sin(toEar - up), Math.cos(toEar - up));
  ctx.lineWidth = 3 * s;
  ctx.strokeStyle = "#ff5a36";
  ctx.beginPath();
  ctx.arc(shoulder.x, shoulder.y, len * 0.45, up, toEar, turn < 0);
  ctx.stroke();

  drawDot(ctx, ear, 7 * s);
  drawDot(ctx, shoulder, 7 * s);

  // 글자 (검은 바탕에 흰 글씨)
  const label = (text, x, y, size) => {
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    const tw = ctx.measureText(text).width;
    const bx = Math.min(Math.max(x, 4), w - tw - 16 * s);
    ctx.fillStyle = "rgba(0,0,0,0.72)";
    ctx.fillRect(bx, y - size, tw + 12 * s, size * 1.4);
    ctx.fillStyle = "#fff";
    ctx.fillText(text, bx + 6 * s, y);
  };
  label("귀", ear.x + 12 * s, ear.y - 8 * s, 16 * s);
  label("어깨", shoulder.x + 12 * s, shoulder.y + 22 * s, 16 * s);
  label(`앱이 잰 목 각도 ${angle}°`, 8 * s, 34 * s, 24 * s);
}

function resumeVerify() {
  if (freeze.hidden) return;
  clearFreeze();
  stage.hidden = false;
  loopPaused = false;
  if (source.on()) watchVerify();
}
$("v-resume").addEventListener("click", resumeVerify);

function updateVerifyMae() {
  const entries = getVerify();
  const mae = meanAbsError(entries);
  const filled = entries.filter((e) => e.manual != null).length;
  $("v-mae").textContent =
    mae == null
      ? "각도기로 잰 값을 넣으면 평균 오차가 계산돼요."
      : `평균 오차: ${round1(mae)}° (각도기 값을 넣은 ${filled}개의 |앱 − 각도기| 평균)`;
}

function renderVerify() {
  const body = $("v-table").querySelector("tbody");
  const entries = getVerify();
  body.replaceChildren(
    ...entries.map((entry, i) => {
      const errCell = el("td");
      const showErr = () => {
        errCell.textContent = entry.manual == null ? "–" : `${round1(entry.appAngle - entry.manual) > 0 ? "+" : ""}${round1(entry.appAngle - entry.manual)}`;
      };
      showErr();
      const input = el("input", {
        type: "number", inputmode: "decimal", step: "any", min: "0", max: "180",
        "aria-label": `${i + 1}번 각도기로 잰 각도`,
      });
      if (entry.manual != null) input.value = entry.manual;
      input.addEventListener("input", () => {
        const v = input.value === "" ? null : Number(input.value);
        entry.manual = v != null && Number.isFinite(v) ? v : null;
        saveList("verify", entries);
        showErr();
        updateVerifyMae();
      });
      const del = el("button", {
        class: "x", type: "button", text: "✕", "aria-label": `${i + 1}번 기록 지우기`,
        onclick: () => {
          saveList("verify", entries.filter((e) => e !== entry));
          renderVerify();
        },
      });
      return el("tr", {}, [
        el("td", { text: i + 1 }),
        el("td", { text: entry.appAngle }),
        el("td", {}, input),
        errCell,
        el("td", {}, del),
      ]);
    }),
  );
  if (!entries.length) {
    body.append(el("tr", {}, el("td", { colspan: "5", text: "아직 기록이 없어요.", style: "text-align:center" })));
  }
  updateVerifyMae();
}

$("v-csv").addEventListener("click", () => {
  download(`${filePrefix(testMark())}_정확도검증_${stampForFile(localStamp())}.csv`, verifyCsv(getVerify()));
});
$("v-clear").addEventListener("click", () => {
  if (!getVerify().length || !window.confirm("검증 기록을 모두 지울까요?")) return;
  saveList("verify", []);
  renderVerify();
});

// ---------------- 추천 독서대 각도 찾기 ----------------

let standAngles = [30, 45, 60];

function renderStandAngles() {
  $("t-angles").replaceChildren(
    ...standAngles.map((a) =>
      el("span", { class: "chip" }, [
        `${a}°`,
        el("button", {
          type: "button", text: "✕", "aria-label": `${a}도 빼기`,
          onclick: () => {
            standAngles = standAngles.filter((x) => x !== a);
            renderStandAngles();
          },
        }),
      ]),
    ),
  );
}
renderStandAngles();

function standError(text) {
  $("t-error").textContent = text;
  $("t-error").hidden = !text;
}

function addStandAngle() {
  const v = numberFrom("t-new");
  if ($("t-new").value === "" || Number.isNaN(v) || v < 0 || v > 90) return standError("0~90 사이의 각도를 넣어 주세요.");
  if (standAngles.includes(v)) return standError("이미 있는 각도예요.");
  standAngles = [...standAngles, v].sort((p, q) => p - q);
  $("t-new").value = "";
  standError("");
  renderStandAngles();
}
$("t-add").addEventListener("click", addStandAngle);
$("t-new").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault(); // 엔터로 폼이 제출되지 않게
    addStandAngle();
  }
});

/** 순서 섞기 (피셔–예이츠 방법: 뒤에서부터 아무 칸과 자리를 바꾼다) */
function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 하던 각도 추천을 저장해 둔다 → 중간에 닫혀도 이어서 할 수 있다 */
const saveRun = () => store.save(keyOf("standRun"), standRun);
const savedRun = () => store.load(keyOf("standRun"), null);

function syncStandPerson() {
  const code = $("t-code").value.trim().toUpperCase();
  const person = code ? personOf(code) : null;
  $("t-person").textContent = person
    ? `${code}의 숙임 기준 ${slouchThreshold(person.upright, person.extra)}° (바른 자세 ${person.upright}° + ${person.extra}°)를 그대로 써요.`
    : `처음 측정하는 참여자는 첫 각도 전에 바른 자세를 10초 재요. (숙임 기준 = 바른 자세 + ${DEFAULT_EXTRA_DEG}°)`;
}
$("t-code").addEventListener("input", syncStandPerson);

function openStandSetup() {
  const run = savedRun();
  $("t-resume").hidden = !run;
  if (run) {
    $("t-resume-text").textContent = `하던 측정이 있어요: ${run.code} · ${run.order.length}개 각도 중 ${run.results.length}개 끝남 · 다음은 독서대 ${run.order[run.index]}°`;
  }
  standError("");
  syncStandPerson();
  show("stand-setup");
}
$("t-continue").addEventListener("click", () => {
  standRun = savedRun();
  if (!standRun) return;
  if (standRun.pending) showStandScore(); // 재기는 끝났고 점수만 남았다
  else standStep();
});
$("t-discard").addEventListener("click", () => {
  if (!window.confirm("하던 각도 추천을 버릴까요? 이미 잰 각도의 기록은 '기록 보기'에 남아 있어요.")) return;
  store.save(keyOf("standRun"), null);
  openStandSetup();
});

$("form-stand").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("t-code").value.trim().toUpperCase();
  if (!code) return;
  if (standAngles.length < 3) return standError("독서대 각도를 3개 이상 넣어 주세요.");
  if (savedRun() && !window.confirm("하던 각도 추천이 있어요. 버리고 새로 시작할까요?")) return;
  standError("");
  standRun = {
    code,
    perSec: Math.max(1, Math.round(numberFrom("t-minutes") * 60)),
    order: shuffled(standAngles), // 순서 때문에 생기는 차이(피로 등)를 줄이려고 무작위로 섞는다
    index: 0,
    results: [],
    pending: null,  // 방금 잰 각도 (불편함 점수를 기다리는 중)
    sideChosen: false,
  };
  standStep();
});

/** 지금 순서의 독서대 각도를 안내하고 측정한다 */
function standStep() {
  const run = standRun;
  saveRun();
  const angle = run.order[run.index];
  const position = `${run.index + 1}/${run.order.length}`;
  const keepSide = run.sideChosen && sideLock.locked;
  openPrep({
    title: `${position}번째 측정`,
    instruction: `독서대를 ${angle}°로 맞추고 시작을 누르세요`,
    keepSide, // 두 번째 각도부터는 같은 쪽을 계속 잰다
    onStart: async () => {
      run.sideChosen = true;
      if (!personOf(run.code)) {
        const base = await runBaseline();
        if (base.back) {
          wakeOff();
          run.sideChosen = false;
          return standStep();
        }
        savePerson(run.code, { upright: base.angle, extra: DEFAULT_EXTRA_DEG, measuredAt: localStamp() });
      }
      const { upright, extra } = personOf(run.code);
      const threshold = slouchThreshold(upright, extra);
      const id = newId();
      const toSession = (result) => ({
        id, kind: "stand", code: run.code, standAngle: angle, alertOn: false, round: run.index + 1,
        startedAt: result.startedAt, plannedSec: run.perSec, upright, extra, threshold,
        ...measureInfo(result),
        stats: result.stats,
        summary: summarizeExperiment(result.records, result.stats),
        discomfort: null,
        records: result.records,
      });
      const result = await runMeasurement({
        durationSec: run.perSec,
        threshold,
        alertOn: false, // 각도 추천은 측정만 한다
        label: `독서대 ${angle}° (${position})`,
        onSave: (soFar) => store.save(keyOf("draft"), toSession(soFar)),
      });
      if (!result.records.length) return standStep();

      const session = toSession(result);
      if (saveSession(session)) store.save(keyOf("draft"), null);
      const m = session.summary;
      run.pending = {
        sessionId: id, standAngle: angle, order: run.index + 1, meanAngle: m.meanAngle,
        overPct: m.overPct, validPct: m.validPct, discomfort: null,
      };
      saveRun();
      showStandScore();
    },
  });
}

function showStandScore() {
  const p = standRun.pending;
  $("c-title").textContent = `독서대 ${p.standAngle}° 측정 끝`;
  for (const b of $("c-scores").querySelectorAll("button")) b.setAttribute("aria-checked", "false");
  p.discomfort = null;
  $("c-next").disabled = true;
  $("c-next").textContent = standRun.index + 1 < standRun.order.length ? "다음 각도로" : "결과 보기";
  const low = p.validPct < LOW_TRUST_PCT;
  $("c-lowtrust").textContent = low
    ? `다시 측정 권장: 유효 데이터가 ${p.validPct}%예요(${LOW_TRUST_PCT}% 미만). 귀와 어깨가 잘 보이게 카메라를 맞추고 이 각도를 다시 재 주세요.`
    : "";
  $("c-lowtrust").hidden = !low;
  show("stand-score");
}

for (const b of $("c-scores").querySelectorAll("button")) {
  b.setAttribute("role", "radio");
  b.setAttribute("aria-checked", "false");
  b.addEventListener("click", () => {
    if (!standRun?.pending) return;
    standRun.pending.discomfort = Number(b.dataset.score);
    for (const other of $("c-scores").querySelectorAll("button")) other.setAttribute("aria-checked", String(other === b));
    $("c-next").disabled = false;
  });
}

$("c-redo").addEventListener("click", () => {
  const run = standRun;
  if (!run?.pending || !window.confirm("방금 잰 기록은 지워지고 이 각도를 새로 재요. 다시 잴까요?")) return;
  saveList("sessions", getSessions().filter((s) => s.id !== run.pending.sessionId));
  run.pending = null;
  saveRun();
  standStep();
});

$("c-next").addEventListener("click", () => {
  const run = standRun;
  if (!run?.pending || run.pending.discomfort == null) return;
  const session = getSessions().find((s) => s.id === run.pending.sessionId);
  if (session) saveSession({ ...session, discomfort: run.pending.discomfort });
  run.results.push(run.pending);
  run.pending = null;
  run.index += 1;
  if (run.index < run.order.length) {
    saveRun();
    return standStep();
  }

  // 모든 각도를 다 쟀다 → 결과를 저장한다 (추천 판단은 볼 때마다 새로 계산한다)
  const { upright, extra } = personOf(run.code);
  const record = {
    id: newId(), ...testMark(), date: localStamp(), code: run.code, perSec: run.perSec,
    upright, threshold: slouchThreshold(upright, extra), results: run.results,
  };
  const saved = saveList("stands", [record, ...getStands()]);
  if (saved) store.save(keyOf("standRun"), null);
  standRun = null;
  showStandResult(record, saved);
});

/**
 * 추천 판단. 저장해 두지 않고 볼 때마다 지금의 정확도 검증 기록으로 계산한다
 * → 정확도 검증을 나중에 해도 예전 결과에 바로 반영된다.
 */
const analysisOf = (run) => analyzeStand(run.results, meanAbsError(getVerify()));

let shownStand = null;

function showStandResult(run, saved = true) {
  shownStand = run;
  const a = analysisOf(run);
  $("r-title").textContent = `${run.code} · ${run.date} · 각도마다 ${mmss(run.perSec)} · 숙임 기준 ${run.threshold}°`;

  $("r-tiles").replaceChildren(
    tile("측정한 각도 중 추천", a.best ? a.best.standAngle : "–", a.best ? "°" : "", a.best ? `평균 목 각도 ${a.best.meanAngle}°` : ""),
    tile("2등과의 차이", a.gap ?? "–", a.gap == null ? "" : "°", a.second ? `2등은 독서대 ${a.second.standAngle}°` : ""),
  );

  // 안내 문구들
  const msgs = [];
  const warn = (text) => msgs.push(el("p", { class: "warn", text }));
  const info = (text) => msgs.push(el("p", { class: "info", text }));
  if (!a.best) warn("측정 가능한 데이터가 없어서 추천하지 못했어요. 카메라 위치를 확인하고 다시 측정해 주세요.");
  if (a.verdict === "unclear") {
    warn(a.gap === 0
      ? "차이가 뚜렷하지 않음: 1등과 2등의 평균 목 각도가 같아요."
      : `차이가 뚜렷하지 않음: 1등과 2등의 차이 ${a.gap}°가 앱의 평균 오차 ${a.verifyError}°보다 작아요. 어느 쪽이 더 낫다고 말하기 어려워요.`);
  }
  if (a.verdict === "clear") info(`1등과 2등의 차이는 ${a.gap}°이고 앱의 평균 오차는 ${a.verifyError}°예요. 차이가 오차보다 작지 않아요.`);
  if (a.verdict === "unknown") {
    info("차이가 뚜렷한지 아직 판단할 수 없어요. '정확도 검증'에서 각도기 값을 넣으면 이 결과에도 자동으로 반영돼요.");
  }
  if (a.discomfortWarning) {
    warn(`독서대 ${a.best.standAngle}°는 목을 가장 덜 숙였지만 불편함이 ${a.best.discomfort}점으로, ${a.discomfortWarning.standAngle}°(${a.discomfortWarning.discomfort}점)보다 2점 이상 높아요. 함께 생각해 보세요.`);
  }
  if (a.lowTrust.length) {
    warn(`다시 측정 권장: ${a.lowTrust.map((x) => `${x}°`).join(", ")} 측정은 유효 데이터가 ${LOW_TRUST_PCT}%보다 적어요.`);
  }
  if (a.fit.status === "ok") info(`참고: 점들에 2차 곡선을 맞추면 가장 낮은 곳은 독서대 ${a.fit.x}° 근처예요. 직접 잰 값이 아니라 추정이에요.`);
  if (!saved) warn("이 브라우저에 결과를 저장하지 못했어요. 지금 CSV를 내려받아 주세요.");
  $("r-messages").replaceChildren(...msgs);

  // 표
  const sorted = [...run.results].sort((p, q) => p.standAngle - q.standAngle);
  $("r-table").querySelector("tbody").replaceChildren(
    ...sorted.map((r) => {
      const first = el("td", { text: r.standAngle });
      if (a.best && r.standAngle === a.best.standAngle) first.append(el("span", { class: "tag best", text: "추천" }));
      const validCell = el("td", { text: r.validPct });
      if (r.validPct < LOW_TRUST_PCT) validCell.append(el("span", { class: "tag", text: "다시 측정 권장" }));
      return el("tr", {}, [
        first,
        el("td", { text: r.order }),
        el("td", { text: r.meanAngle ?? "–" }),
        el("td", { text: r.overPct ?? "–" }),
        el("td", { text: discomfortOf(r) ?? "–" }),
        validCell,
      ]);
    }),
  );

  show("stand-result");
  drawStandChart(run);
}

function downloadStand(run) {
  download(`${filePrefix(run)}_각도추천_${fileSafe(run.code)}_${stampForFile(run.date)}.csv`, standCsv(run, analysisOf(run)));
}
$("r-csv").addEventListener("click", () => {
  if (shownStand) downloadStand(shownStand);
});

// ---------------- 그래프 (SVG) ----------------

const SVG_NS = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}

/** 그래프의 표시를 누르거나 가리키면 설명을 띄운다 */
function addTip(hit, text, card, tip) {
  hit.setAttribute("aria-label", text);
  const showTip = () => {
    const c = card.getBoundingClientRect();
    const h = hit.getBoundingClientRect();
    tip.textContent = text;
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    const x = Math.min(Math.max(h.left + h.width / 2 - c.left, half + 4), c.width - half - 4);
    tip.style.left = `${x}px`;
    tip.style.top = `${h.top - c.top + 8}px`;
  };
  const hide = () => { tip.hidden = true; };
  for (const type of ["pointerenter", "focus", "click"]) hit.addEventListener(type, showTip);
  for (const type of ["pointerleave", "blur"]) hit.addEventListener(type, hide);
}

/** 눈금 간격을 1, 2, 5, 10 … 중에서 보기 좋게 고른다 */
function niceStep(span, target = 4) {
  const raw = span / target;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / pow;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
}

function drawStandChart(run) {
  const box = $("r-chart");
  const tip = $("r-tooltip");
  tip.hidden = true;
  const a = analysisOf(run);
  const pts = run.results.filter((r) => r.meanAngle != null).sort((p, q) => p.standAngle - q.standAngle);
  if (!pts.length) {
    box.replaceChildren(el("p", { class: "hint", text: "그릴 데이터가 없어요." }));
    return;
  }

  const W = 360, H = 250, L = 38, R = 16, T = 34, B = 40;
  const xs = pts.map((p) => p.standAngle);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const padX = Math.max((maxX - minX) * 0.08, 2);
  const coef = a.fit.coef;

  // 곡선은 측정한 범위 안에서만 그린다 (범위 밖은 믿을 수 없으므로)
  const curve = []; // 가장 낮은 곳을 추정할 수 있을 때만 그린다
  if (a.fit.status === "ok") {
    for (let i = 0; i <= 60; i++) {
      const x = minX + ((maxX - minX) * i) / 60;
      curve.push({ x, y: evalQuadratic(coef, x) });
    }
  }
  const ys = [...pts.map((p) => p.meanAngle), ...curve.map((c) => c.y)];
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (hi - lo < 4) { lo -= 2; hi += 2; }
  const step = niceStep(hi - lo);
  lo = Math.floor((lo - step * 0.2) / step) * step;
  hi = Math.ceil((hi + step * 0.2) / step) * step;

  const sx = (x) => L + ((x - (minX - padX)) / (maxX - minX + 2 * padX)) * (W - L - R);
  const sy = (y) => T + (1 - (y - lo) / (hi - lo)) * (H - T - B);

  const root = svg("svg", {
    viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": "독서대 각도별 평균 목 각도 그래프. 같은 값이 아래 표에 있습니다.",
  });

  // 가로 눈금선과 세로축 숫자
  for (let y = lo; y <= hi + 1e-9; y += step) {
    root.append(svg("line", { class: "grid", x1: L, x2: W - R, y1: sy(y), y2: sy(y) }));
    root.append(svg("text", { x: L - 6, y: sy(y) + 4, "text-anchor": "end" }, `${round1(y)}`));
  }
  root.append(svg("text", { x: 4, y: 14, class: "title-text" }, "평균 목 각도(°)"));
  // 가로축: 실제로 측정한 독서대 각도에 눈금
  for (const x of xs) root.append(svg("text", { x: sx(x), y: H - B + 16, "text-anchor": "middle" }, `${x}°`));
  root.append(svg("text", { x: (L + W - R) / 2, y: H - 6, "text-anchor": "middle", class: "title-text" }, "독서대 각도(°)"));

  // 2차 곡선
  if (curve.length) {
    const d = curve.map((c, i) => `${i ? "L" : "M"}${sx(c.x).toFixed(1)},${sy(c.y).toFixed(1)}`).join(" ");
    root.append(svg("path", { class: "curve", d }));
  }

  // 추정 최적 각도: 세로 점선 + 마름모
  if (a.fit.status === "ok") {
    const ox = sx(a.fit.x), oy = sy(a.fit.y);
    root.append(svg("line", { class: "opt-line", x1: ox, x2: ox, y1: T - 6, y2: H - B }));
    root.append(svg("path", { class: "opt", d: `M${ox},${oy - 7} L${ox + 7},${oy} L${ox},${oy + 7} L${ox - 7},${oy} Z` }));
    const leftHalf = ox < (L + W - R) / 2;
    root.append(svg("text", {
      x: ox + (leftHalf ? 6 : -6), y: T - 10, "text-anchor": leftHalf ? "start" : "end", class: "title-text",
    }, `추정 최적 ${a.fit.x}°`));
  }

  // 측정한 점
  const card = box.closest(".chart-card");
  for (const p of pts) {
    const cx = sx(p.standAngle), cy = sy(p.meanAngle);
    const isBest = a.best && p.standAngle === a.best.standAngle;
    const low = p.validPct < LOW_TRUST_PCT;
    root.append(svg("circle", { class: `pt${low ? " low" : ""}${isBest ? " best" : ""}`, cx, cy, r: isBest ? 7 : 6 }));
    if (isBest) {
      // 추정 최적 마름모와 글자가 겹치지 않게 반대쪽 옆에 적는다
      const right = a.fit.status === "ok" ? a.fit.x <= p.standAngle : cx < W / 2;
      const fits = right ? cx + 40 < W : cx - 40 > L;
      const side = fits ? right : !right;
      root.append(svg("text", { x: cx + (side ? 12 : -12), y: cy - 9, "text-anchor": side ? "start" : "end", class: "title-text" }, "추천"));
    }
    // 손가락으로 누르기 쉽게 점보다 큰 투명한 원을 겹쳐 둔다
    const hit = svg("circle", { class: "hit", cx, cy, r: 20, tabindex: "0", role: "img" });
    const text = `독서대 ${p.standAngle}° · 평균 목 각도 ${p.meanAngle}° · 불편함 ${discomfortOf(p) ?? "–"}점 · 유효 ${p.validPct}%${low ? " (다시 측정 권장)" : ""}`;
    addTip(hit, text, card, tip);
    root.append(hit);
  }

  // 범례
  const legend = el("div", { class: "legend" });
  const item = (shape, text) => {
    const icon = svg("svg", { viewBox: "0 0 22 12", "aria-hidden": "true" });
    icon.append(shape);
    legend.append(el("span", {}, [icon, text]));
  };
  item(svg("circle", { class: "pt", cx: 11, cy: 6, r: 4.5 }), "측정한 평균 목 각도");
  if (pts.some((p) => p.validPct < LOW_TRUST_PCT)) item(svg("circle", { class: "pt low", cx: 11, cy: 6, r: 4.5 }), "유효 데이터 부족");
  if (curve.length) item(svg("path", { class: "curve", d: "M1,6 L21,6" }), "2차 곡선(참고)");
  if (a.fit.status === "ok") item(svg("path", { class: "opt", d: "M11,1 L16,6 L11,11 L6,6 Z" }), "추정 최적 각도");

  box.replaceChildren(root, legend);
}

// ---------------- 두 조건 비교 ----------------

/** "+3.2" / "−1.5" 처럼 부호를 붙인다 */
const signed = (v) => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`);

function openCompare() {
  show("compare");
  renderCompare();
}
for (const radio of document.querySelectorAll('input[name="k-by"], input[name="k-metric"]')) radio.addEventListener("change", renderCompare);

function renderCompare() {
  const by = checkedValue("k-by");
  const metric = checkedValue("k-metric");
  const how = COMPARISONS[by];
  const what = METRICS[metric];
  const result = compareConditions(getSessions(), by, metric);
  const { rows, mean } = result;

  // 한 문장 요약
  const lines = [];
  if (mean) {
    const change = mean.diff === 0 ? "평균으로 더 크지도 작지도 않았어요" : `평균 ${Math.abs(mean.diff)}${what.unit} ${mean.diff < 0 ? "작았어요" : "컸어요"}`;
    lines.push(el("p", { class: "status", text: `'${how.b}' 쪽이 '${how.a}' 쪽보다 ${change}. (참여자 ${rows.length}명 중 줄어든 사람 ${result.lower}명, 늘어난 사람 ${result.higher}명)` }));
    if (rows.length < 5) lines.push(el("p", { class: "hint", text: "참여자가 적으면 우연히 생긴 차이일 수 있어요. 보고서에 참여자 수를 함께 적어 주세요." }));
  } else {
    lines.push(el("p", { class: "info", text: `아직 비교할 수 있는 짝이 없어요. 같은 참여자가 두 조건(${how.a}, ${how.b})을 모두 재야 해요.` }));
  }
  const mixed = rows.filter((x) => x.mixedThreshold).map((x) => x.code);
  if (mixed.length) lines.push(el("p", { class: "warn", text: `${mixed.join(", ")}: 바른 자세를 다시 재서 측정마다 숙임 기준이 달라요. 이 값은 공정하게 비교할 수 없어요.` }));
  for (const x of result.missing) lines.push(el("p", { class: "hint", text: `${x.code}: 비교에서 빠짐 — ${x.reason}` }));
  if (result.excluded) lines.push(el("p", { class: "hint", text: `유효 데이터가 ${RETRY_PCT}% 미만이거나 계획한 시간의 절반도 못 잰 측정 ${result.excluded}개는 뺐어요.` }));
  $("k-notes").replaceChildren(...lines);

  // 표
  $("k-head").replaceChildren(...["참여자", how.a, how.b, "차이"].map((text) => el("th", { text })));
  const line = (name, x, cls = "") => el("tr", { class: cls }, [name, x.a, x.b, signed(x.diff)].map((text) => el("td", { text })));
  $("k-body").replaceChildren(
    ...rows.map((x) => line(x.code, x)),
    ...(mean ? [line("전체 평균", mean, "total")] : []),
  );
  $("k-table").hidden = !rows.length;
  $("k-unit").textContent = `단위: ${what.unit}. 차이 = ${how.b} − ${how.a}. 모두 작을수록 좋은 값이에요.`;
  $("k-unit").hidden = !rows.length;
  $("k-card").hidden = !rows.length;
  $("k-title").textContent = `${what.name} (${what.unit})`;
  if (rows.length) drawCompareChart(result, how, what);
}

/** 참여자마다 두 조건의 값을 점으로 찍고 선으로 잇는다. 맨 아래 줄은 전체 평균 */
function drawCompareChart({ rows, mean }, how, what) {
  const box = $("k-chart");
  const tip = $("k-tooltip");
  tip.hidden = true;
  const card = box.closest(".chart-card");
  const list = [...rows.map((x) => ({ ...x, name: x.code })), { ...mean, name: "전체 평균", total: true }];
  const W = 360, L = 78, R = 30, T = 10, ROW = 38, B = 26;
  const H = T + list.length * ROW + B;
  const top = Math.max(...list.flatMap((x) => [x.a, x.b]), 1);
  const step = niceStep(top);
  const hi = Math.ceil(top / step) * step;
  const sx = (v) => L + (v / hi) * (W - L - R);

  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": `${what.name}: 참여자별 비교 (${how.a}, ${how.b}). 같은 값이 아래 표에 있습니다.` });
  for (let v = 0; v <= hi + 1e-9; v += step) {
    root.append(svg("line", { class: "grid", x1: sx(v), x2: sx(v), y1: T, y2: H - B }));
    root.append(svg("text", { x: sx(v), y: H - B + 16, "text-anchor": "middle" }, `${round1(v)}`));
  }
  list.forEach((x, i) => {
    const y = T + ROW * (i + 0.5);
    if (x.total) root.append(svg("line", { class: "total-line", x1: 0, x2: W, y1: T + ROW * i, y2: T + ROW * i }));
    const name = x.name.length > 7 ? `${x.name.slice(0, 6)}…` : x.name;
    root.append(svg("text", { x: L - 14, y: y + 4, "text-anchor": "end", class: x.total ? "title-text" : "" }, name));
    root.append(svg("line", { class: "link", x1: sx(x.a), x2: sx(x.b), y1: y, y2: y }));
    // 두 값이 거의 같으면 점이 겹쳐 하나가 가려지므로 위아래로 살짝 벌린다
    const gap = Math.abs(sx(x.a) - sx(x.b)) < 12 ? 6 : 0;
    root.append(svg("circle", { class: "pt first", cx: sx(x.a), cy: y - gap, r: 6 }));
    root.append(svg("circle", { class: "pt second", cx: sx(x.b), cy: y + gap, r: 6 }));
    if (x.total) { // 숫자는 평균 줄에만 적고, 나머지는 눌러서 보거나 표에서 본다
      const right = x.b >= x.a;
      root.append(svg("text", { x: sx(x.a) + (right ? -10 : 10), y: y + 4, "text-anchor": right ? "end" : "start", class: "title-text" }, `${x.a}`));
      root.append(svg("text", { x: sx(x.b) + (right ? 10 : -10), y: y + 4, "text-anchor": right ? "start" : "end", class: "title-text" }, `${x.b}`));
    }
    const hit = svg("rect", { class: "hit", x: 0, y: y - ROW / 2, width: W, height: ROW, tabindex: "0", role: "img" });
    addTip(hit, `${x.name} · ${how.a} ${x.a}${what.unit} → ${how.b} ${x.b}${what.unit} (${signed(x.diff)})`, card, tip);
    root.append(hit);
  });

  const legend = el("div", { class: "legend" });
  for (const [cls, text] of [["first", how.a], ["second", how.b]]) {
    const icon = svg("svg", { viewBox: "0 0 22 12", "aria-hidden": "true" });
    icon.append(svg("circle", { class: `pt ${cls}`, cx: 11, cy: 6, r: 4.5 }));
    legend.append(el("span", {}, [icon, text]));
  }
  box.replaceChildren(legend, root);
}

$("k-csv").addEventListener("click", () => {
  const by = checkedValue("k-by");
  download(`${filePrefix(testMark())}_비교_${by === "alert" ? "알림" : "독서대"}_${stampForFile(localStamp())}.csv`, comparisonCsv(getSessions(), by, testMode));
});

// ---------------- 기록 보기 ----------------

const testTag = (x) => (x.test ? el("span", { class: "tag", text: "테스트" }) : null);

function openHistory() {
  show("history");
  $("h-example").hidden = !testMode;
  const sessions = getSessions();
  $("h-sessions").replaceChildren(
    ...sessions.map((s) => {
      const isExp = s.stats != null; // 새 방식의 기록 (실험 측정, 각도 추천)
      const tag = (on, text) => (on ? el("span", { class: "tag", text }) : null);
      const title = isExp
        ? `${s.code} · ${bookLabel(s)} · ${s.kind === "stand" ? "각도 추천" : alertLabel(s)} · ${s.round}번째`
        : `${s.code} · ${s.condition} · 알림 ${s.mode}`;
      const m = s.summary;
      const detail = isExp ? ` · 넘은 시간 ${pct(m.overPct)} · 5초 넘게 ${m.slouchCount}회` : "";
      return el("li", {}, [
        el("div", {}, [
          title, testTag(s), tag(!isExp, "예전 방식"), tag(s.interrupted, "중간에 끊김"), tag(isExp && m.retry, "다시 측정 권장"),
        ]),
        el("div", {
          class: "meta",
          text: `${s.startedAt} · ${mmss(m.totalSec)} · 평균 ${deg(m.meanAngle)}${detail} · 유효 ${pct(m.validPct)}`,
        }),
        el("div", { class: "row" }, [
          isExp && el("button", { class: "btn small", type: "button", text: "결과 보기", onclick: () => showSummary(s, true) }),
          isExp && s.discomfort == null && el("button", {
            class: "btn small", type: "button", text: "불편함 점수 넣기", onclick: () => askDiscomfort(s, () => openHistory()),
          }),
          el("button", { class: "btn small", type: "button", text: "CSV", onclick: () => downloadSession(s) }),
          el("button", {
            class: "btn small danger", type: "button", text: "지우기",
            onclick: () => {
              if (!window.confirm("이 기록을 지울까요?")) return;
              saveList("sessions", getSessions().filter((x) => x.id !== s.id));
              openHistory();
            },
          }),
        ]),
      ]);
    }),
  );
  if (!sessions.length) $("h-sessions").append(el("li", { class: "empty", text: "아직 측정한 기록이 없어요." }));

  renderHeads();

  const stands = getStands();
  $("h-stands").replaceChildren(
    ...stands.map((r) =>
      el("li", {}, [
        el("div", {}, [
          `${r.code} · ${[...r.results].map((x) => x.standAngle).sort((p, q) => p - q).map((x) => `${x}°`).join(", ")}`,
          testTag(r),
        ]),
        el("div", {
          class: "meta",
          text: `${r.date} · 추천 독서대 ${deg(analysisOf(r).best?.standAngle ?? null)}`,
        }),
        el("div", { class: "row" }, [
          el("button", { class: "btn small", type: "button", text: "결과 보기", onclick: () => showStandResult(r) }),
          el("button", {
            class: "btn small", type: "button", text: "CSV",
            onclick: () => downloadStand(r),
          }),
          el("button", {
            class: "btn small danger", type: "button", text: "지우기",
            onclick: () => {
              if (!window.confirm("이 결과를 지울까요?")) return;
              saveList("stands", getStands().filter((x) => x.id !== r.id));
              openHistory();
            },
          }),
        ]),
      ]),
    ),
  );
  if (!stands.length) $("h-stands").append(el("li", { class: "empty", text: "아직 추천 결과가 없어요." }));
}

/** 새 방식의 모든 측정을 오래된 것부터 한 파일로 내려받는다 */
function downloadAll(name, makeCsv) {
  const sessions = newSessions().reverse();
  if (!sessions.length) return window.alert("아직 측정한 기록이 없어요.");
  download(`${filePrefix(testMark())}_${name}_${stampForFile(localStamp())}.csv`, makeCsv(sessions));
}
$("h-summary-csv").addEventListener("click", () => downloadAll("전체요약", experimentSummaryCsv));
$("h-seconds-csv").addEventListener("click", () => downloadAll("전체1초기록", allSecondsCsv));
$("h-example").addEventListener("click", () => {
  if (!testMode) return;
  for (const s of exampleSessions()) saveSession(s);
  openHistory();
});
$("h-clear").addEventListener("click", () => {
  if (!window.confirm("실험 측정, 고개 숙임 측정, 참여자별 기준, 각도 추천 결과를 모두 지울까요? (되돌릴 수 없어요)")) return;
  saveList("sessions", []);
  saveList("stands", []);
  saveList("heads", []);
  store.save(keyOf("headPeople"), {});
  store.save(keyOf("people"), {});
  store.save(keyOf("standRun"), null);
  openHistory();
});

// ---------------- 테스트 모드 ----------------

$("opt-test").checked = false; // 새로 고침 때 브라우저가 체크를 되살리지 않게
$("opt-test").addEventListener("change", () => {
  testMode = $("opt-test").checked;
  $("test-banner").hidden = !testMode;
});

// ---------------- 시작 ----------------

const recovered = recoverDrafts();
if (recovered.length) {
  const what = (s) => (s.kind === "head" ? `고개 숙임 조건 ${s.condition}` : `${bookLabel(s)} · ${s.kind === "stand" ? "각도 추천" : alertLabel(s)}`);
  const list = recovered.map((s) => `${s.code} · ${what(s)} (${mmss(s.summary.totalSec)}까지${s.test ? ", 테스트" : ""})`);
  $("recovered").textContent = `지난번에 측정 도중 앱이 닫혔어요. 그때까지의 기록을 '기록 보기'에 저장해 두었어요: ${list.join(", ")}`;
  $("recovered").hidden = false;
}
show("home");
$("storage-warning").hidden = store.isPersistent();
