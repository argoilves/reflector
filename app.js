"use strict";

// Kõik mudeli ja eelseadete numbrid on koondatud siia.
const MODEL = Object.freeze({
  presets: Object.freeze({
    urban: Object.freeze({
      label: "Linn",
      speedKmh: 50,
      description: "Linnastsenaariumis on sõiduki kiirus 50 km/h."
    }),
    highway: Object.freeze({
      label: "Maantee",
      speedKmh: 90,
      description: "Maanteestsenaariumis on sõiduki kiirus 90 km/h."
    })
  }),
  visibility: Object.freeze({
    reflector: Object.freeze({ label: "Helkuriga", detectionDistanceM: 150 }),
    noReflector: Object.freeze({ label: "Ilma helkurita", detectionDistanceM: 30 })
  }),
  reactionTimeSeconds: 1.5,
  brakingDecelerationMps2: 7,
  visualRoadDistanceM: 300,
  visualStartPercent: -4,
  visualPedestrianPercent: 70,
  visualCollisionEndPercent: 86,
  animation: Object.freeze({
    detectionMinMs: 700,
    detectionExtraMs: 4900,
    minimumMovementMs: 350
  })
});

const state = {
  presetKey: "urban",
  phase: "ready",
  results: null,
  timers: new Set(),
  lastFocusedElement: null
};

const elements = {};

function calculateScenario(speedKmh, detectionDistanceM) {
  const speedMps = speedKmh / 3.6;
  const reactionDistanceM = speedMps * MODEL.reactionTimeSeconds;
  const brakingDistanceM = (speedMps ** 2) / (2 * MODEL.brakingDecelerationMps2);
  const stoppingDistanceM = reactionDistanceM + brakingDistanceM;
  const stoppingMarginM = detectionDistanceM - stoppingDistanceM;
  const collision = stoppingMarginM < 0;

  let impactSpeedKmh = 0;
  if (collision) {
    const availableBrakingDistanceM = Math.max(0, detectionDistanceM - reactionDistanceM);
    const impactSpeedSquared = Math.max(0, speedMps ** 2 - (2 * MODEL.brakingDecelerationMps2 * availableBrakingDistanceM));
    impactSpeedKmh = Math.sqrt(impactSpeedSquared) * 3.6;
  }

  return {
    speedKmh,
    detectionDistanceM,
    speedAtDetectionKmh: speedKmh,
    stoppingDistanceM,
    stoppingMarginM,
    collision,
    impactSpeedKmh
  };
}

function calculateAll() {
  const speedKmh = MODEL.presets[state.presetKey].speedKmh;
  return Object.fromEntries(Object.entries(MODEL.visibility).map(([key, visibility]) => [
    key,
    calculateScenario(speedKmh, visibility.detectionDistanceM)
  ]));
}

function getScenarioElement(key) {
  return document.querySelector(`[data-visibility="${key}"]`);
}

function positionForDistance(distanceBeforePedestrianM) {
  const usableWidth = MODEL.visualPedestrianPercent - MODEL.visualStartPercent;
  const clampedDistance = Math.min(MODEL.visualRoadDistanceM, Math.max(0, distanceBeforePedestrianM));
  return MODEL.visualPedestrianPercent - (clampedDistance / MODEL.visualRoadDistanceM) * usableWidth;
}

function setRoadPositions() {
  state.results = calculateAll();
  for (const [key, result] of Object.entries(state.results)) {
    const scenario = getScenarioElement(key);
    const road = scenario.querySelector(".road");
    const detectionPosition = positionForDistance(result.detectionDistanceM);
    scenario.style.setProperty("--detection-position", `${detectionPosition}%`);
    road.style.setProperty("--detection-position", `${detectionPosition}%`);
    road.style.setProperty("--travel-duration", "0ms");
    road.style.setProperty("--vehicle-position", `${MODEL.visualStartPercent}%`);
  }
}

function detectionDuration(result) {
  const travelDistanceM = MODEL.visualRoadDistanceM - result.detectionDistanceM;
  const longestTravelM = MODEL.visualRoadDistanceM - MODEL.visibility.noReflector.detectionDistanceM;
  const travelRatio = Math.max(0, Math.min(1, travelDistanceM / longestTravelM));
  return Math.round(MODEL.animation.detectionMinMs + MODEL.animation.detectionExtraMs * travelRatio);
}

function durationAtDetectionPace(result, fromPercent, toPercent) {
  const detectionPosition = positionForDistance(result.detectionDistanceM);
  const detectionTravelPercent = detectionPosition - MODEL.visualStartPercent;
  const percentPerMs = detectionTravelPercent / detectionDuration(result);
  const travelPercent = Math.abs(toPercent - fromPercent);
  return Math.max(MODEL.animation.minimumMovementMs, Math.round(travelPercent / percentPerMs));
}

function updatePresetUI() {
  const preset = MODEL.presets[state.presetKey];
  elements.selectedSpeed.textContent = formatNumber(preset.speedKmh, 0);
  elements.scenarioDescription.textContent = preset.description;

  document.querySelectorAll("[data-preset]").forEach((button) => {
    const active = button.dataset.preset === state.presetKey;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-checked", String(active));
  });
}

function syncConfigLabels() {
  for (const [key, preset] of Object.entries(MODEL.presets)) {
    const target = document.querySelector(`[data-speed-for="${key}"]`);
    if (target) target.textContent = formatNumber(preset.speedKmh, 0);
  }
  for (const [key, visibility] of Object.entries(MODEL.visibility)) {
    const target = document.querySelector(`[data-detection-distance="${key}"]`);
    if (target) target.textContent = formatNumber(visibility.detectionDistanceM, 0);
  }
}

function formatNumber(value, decimals = 1) {
  return new Intl.NumberFormat("et-EE", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  }).format(value);
}

function setStatus(message) {
  elements.liveStatus.textContent = message;
}

function clearTimers() {
  state.timers.forEach((task) => {
    window.clearTimeout(task.timer);
    task.resolve();
  });
  state.timers.clear();
}

function wait(ms) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = reducedMotion ? 20 : ms;
  return new Promise((resolve) => {
    const task = { timer: 0, resolve };
    task.timer = window.setTimeout(() => {
      state.timers.delete(task);
      resolve();
    }, duration);
    state.timers.add(task);
  });
}

function setButtons() {
  elements.detectionButton.disabled = state.phase !== "ready";
  elements.stoppingButton.disabled = state.phase !== "detected";
  elements.resultButton.disabled = state.phase !== "stopped";
}

function scrollToStoppingView() {
  window.requestAnimationFrame(() => {
    const buttonRect = elements.stoppingButton.getBoundingClientRect();
    const simulationRect = elements.simulationPanel.getBoundingClientRect();
    const visibleAreaHeight = simulationRect.bottom - buttonRect.top;
    const breathingRoom = 12;
    const fitsViewport = visibleAreaHeight + breathingRoom * 2 <= window.innerHeight;
    const topOffset = fitsViewport
      ? Math.max(breathingRoom, (window.innerHeight - visibleAreaHeight) / 2)
      : breathingRoom;
    const scrollTop = Math.max(0, window.scrollY + buttonRect.top - topOffset);
    window.scrollTo({
      top: scrollTop,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
    });
  });
}

async function runDetection() {
  if (state.phase !== "ready") return;
  state.phase = "detecting";
  setButtons();
  setStatus("Autod liiguvad märkamiskohani…");
  scrollToStoppingView();

  const movements = Object.entries(state.results).map(async ([key, result]) => {
    const scenario = getScenarioElement(key);
    const road = scenario.querySelector(".road");
    const duration = detectionDuration(result);
    scenario.classList.add("is-driving");
    road.style.setProperty("--travel-duration", `${duration}ms`);
    void road.offsetWidth;
    road.style.setProperty("--vehicle-position", `${positionForDistance(result.detectionDistanceM)}%`);
    await wait(duration);
    if (state.phase !== "detecting") return;
    scenario.classList.add("is-detected");
    scenario.querySelector(`[data-road-caption="${key}"]`).textContent = `Jalakäija märgati ${formatNumber(result.detectionDistanceM, 0)} m kauguselt.`;
  });

  await Promise.all(movements);
  if (state.phase !== "detecting") return;

  state.phase = "detected";
  setButtons();
  setStatus("Jalakäijad on märgatud");
}

async function runStopping() {
  if (state.phase !== "detected") return;
  state.phase = "stopping";
  setButtons();
  setStatus("Autod pidurdavad…");

  let longestStoppingDuration = 0;
  for (const [key, result] of Object.entries(state.results)) {
    const scenario = getScenarioElement(key);
    const road = scenario.querySelector(".road");
    scenario.classList.add("is-past-detection");
    scenario.classList.add("is-braking");
    const finalDistanceBeforePedestrian = result.collision ? 0 : result.stoppingMarginM;
    const startPosition = positionForDistance(result.detectionDistanceM);
    const finalPosition = positionForDistance(finalDistanceBeforePedestrian);
    const duration = durationAtDetectionPace(result, startPosition, finalPosition);
    longestStoppingDuration = Math.max(longestStoppingDuration, duration);
    road.style.setProperty("--travel-duration", `${duration}ms`);
    void road.offsetWidth;
    road.style.setProperty("--vehicle-position", `${finalPosition}%`);
  }

  await wait(longestStoppingDuration);
  if (state.phase !== "stopping") return;

  for (const [key, result] of Object.entries(state.results)) {
    const scenario = getScenarioElement(key);
    scenario.classList.remove("is-braking");
    scenario.querySelector(`[data-road-caption="${key}"]`).textContent = result.collision
      ? "Auto jõudis jalakäijani. Ava tulemus."
      : "Auto jäi seisma. Ava tulemus.";
  }

  state.phase = "stopped";
  setButtons();
  setStatus("Autod on pidurdamise lõpetanud");
}

async function runResult() {
  if (state.phase !== "stopped") return;
  state.phase = "revealing";
  setButtons();
  setStatus("Tulemuse kuvamine…");

  let longestResultDuration = MODEL.animation.minimumMovementMs;
  for (const [key, result] of Object.entries(state.results)) {
    const scenario = getScenarioElement(key);
    scenario.classList.toggle("has-collision", result.collision);
    if (result.collision) {
      const road = scenario.querySelector(".road");
      const duration = durationAtDetectionPace(
        result,
        MODEL.visualPedestrianPercent,
        MODEL.visualCollisionEndPercent
      );
      longestResultDuration = Math.max(longestResultDuration, duration);
      road.style.setProperty("--travel-duration", `${duration}ms`);
      void road.offsetWidth;
      road.style.setProperty("--vehicle-position", `${MODEL.visualCollisionEndPercent}%`);
    }
    scenario.querySelector(`[data-road-caption="${key}"]`).textContent = result.collision
      ? `Sõiduk põrkas jalakäijaga kokku kiirusel ${formatNumber(result.impactSpeedKmh, 1)} km/h ja liikus edasi.`
      : `Auto peatus ${formatNumber(result.stoppingMarginM, 1)} m enne jalakäijat.`;
  }

  await wait(longestResultDuration);
  if (state.phase !== "revealing") return;

  for (const [key, result] of Object.entries(state.results)) {
    renderMetrics(key, result);
  }
  renderOutcome();
  state.phase = "complete";
  setButtons();
  setStatus("Võrdlus on valmis");
  elements.outcomePanel.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
}

function metric(label, value, tone = "") {
  return `<div class="metric ${tone}"><small>${label}</small><strong>${value}</strong></div>`;
}

function renderMetrics(key, result) {
  const container = document.querySelector(`[data-metrics="${key}"]`);
  const marginTone = result.collision ? "bad" : "good";
  const marginValue = result.collision
    ? `−${formatNumber(Math.abs(result.stoppingMarginM), 1)} m`
    : `+${formatNumber(result.stoppingMarginM, 1)} m`;
  const impactValue = result.collision ? `${formatNumber(result.impactSpeedKmh, 1)} km/h` : "0 km/h";

  container.innerHTML = [
    metric("Valitud kiirus", `${formatNumber(result.speedKmh, 0)} km/h`),
    metric("Märkamise vahemaa", `${formatNumber(result.detectionDistanceM, 0)} m`),
    metric("Kiirus märkamisel", `${formatNumber(result.speedAtDetectionKmh, 0)} km/h`),
    metric("Kogu peatumisteekond", `${formatNumber(result.stoppingDistanceM, 1)} m`),
    metric(result.collision ? "Peatumismaa puudujääk" : "Peatumisvaru", marginValue, marginTone),
    result.collision ? metric("Kokkupõrke kiirus", impactValue, "bad") : ""
  ].join("");
  container.hidden = false;
}

function impactCard(key, result) {
  const visibility = MODEL.visibility[key];
  if (result.collision) {
    return `<div class="impact-card collision"><small>${visibility.label}</small><strong>${formatNumber(result.impactSpeedKmh, 1)}</strong><span>km/h kokkupõrkel</span></div>`;
  }
  return `<div class="impact-card safe"><small>${visibility.label}</small><strong>${formatNumber(result.stoppingMarginM, 1)}</strong><span>m peatumisvaru</span></div>`;
}

function renderOutcome() {
  const reflector = state.results.reflector;
  const noReflector = state.results.noReflector;
  const detectionGain = reflector.detectionDistanceM - noReflector.detectionDistanceM;
  let summary;

  if (!reflector.collision && noReflector.collision) {
    summary = `Helkuriga jalakäijat märgati ${formatNumber(detectionGain, 0)} meetrit varem: sõiduk jõudis peatuda, kuid ilma helkurita jalakäijaga põrkas sõiduk kokku kiirusel ${formatNumber(noReflector.impactSpeedKmh, 1)} km/h.`;
  } else if (!reflector.collision && !noReflector.collision) {
    summary = `Mõlemal juhul jõudis sõiduk peatuda, kuid helkur andis ${formatNumber(detectionGain, 0)} meetrit rohkem märkamisruumi ja sama palju suurema peatumisvaru.`;
  } else {
    summary = `Selles stsenaariumis ei piisanud peatumiseks kummastki märkamise vahemaast. Helkuriga jalakäija puhul oli kokkupõrke kiirus siiski väiksem.`;
  }

  elements.outcomeSummary.textContent = summary;
  elements.impactComparison.innerHTML = impactCard("reflector", reflector) + impactCard("noReflector", noReflector);
  elements.outcomePanel.hidden = false;
}

function resetSimulation(status = "Valmis alustama") {
  clearTimers();
  state.phase = "ready";

  document.querySelectorAll(".scenario").forEach((scenario) => {
    scenario.classList.add("is-resetting");
    scenario.classList.remove("is-driving", "is-detected", "is-past-detection", "is-braking", "has-collision");
    scenario.querySelector(".metric-grid").hidden = true;
    scenario.querySelector(".metric-grid").innerHTML = "";
  });
  setRoadPositions();
  document.querySelectorAll(".scenario").forEach((scenario) => {
    void scenario.offsetWidth;
    scenario.classList.remove("is-resetting");
  });
  document.querySelectorAll("[data-road-caption]").forEach((caption) => {
    caption.textContent = "Jalakäija on veel pimeduses.";
  });
  elements.outcomePanel.hidden = true;
  elements.outcomeSummary.textContent = "";
  elements.impactComparison.innerHTML = "";
  setButtons();
  setStatus(status);
}

function selectPreset(presetKey) {
  if (!MODEL.presets[presetKey]) return;
  state.presetKey = presetKey;
  updatePresetUI();
  resetSimulation(`${MODEL.presets[presetKey].label} valitud`);
}

function openModal() {
  state.lastFocusedElement = document.activeElement;
  elements.infoModal.hidden = false;
  document.body.classList.add("modal-open");
  elements.modalClose.focus();
}

function closeModal() {
  elements.infoModal.hidden = true;
  document.body.classList.remove("modal-open");
  if (state.lastFocusedElement) state.lastFocusedElement.focus();
}

function trapModalFocus(event) {
  if (event.key === "Escape") {
    closeModal();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [elements.modalClose, elements.modalAction];
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function cacheElements() {
  Object.assign(elements, {
    detectionButton: document.getElementById("detection-button"),
    stoppingButton: document.getElementById("stopping-button"),
    resultButton: document.getElementById("result-button"),
    simulationPanel: document.getElementById("simulation-panel"),
    resetButton: document.getElementById("reset-button"),
    selectedSpeed: document.getElementById("selected-speed"),
    scenarioDescription: document.getElementById("scenario-description"),
    liveStatus: document.getElementById("live-status"),
    outcomePanel: document.getElementById("outcome-panel"),
    outcomeSummary: document.getElementById("outcome-summary"),
    impactComparison: document.getElementById("impact-comparison"),
    infoButton: document.getElementById("info-button"),
    infoModal: document.getElementById("info-modal"),
    modalClose: document.getElementById("modal-close"),
    modalAction: document.getElementById("modal-action")
  });
}

function bindEvents() {
  document.getElementById("preset-options").addEventListener("click", (event) => {
    const button = event.target.closest("[data-preset]");
    if (button) selectPreset(button.dataset.preset);
  });
  elements.detectionButton.addEventListener("click", runDetection);
  elements.stoppingButton.addEventListener("click", runStopping);
  elements.resultButton.addEventListener("click", runResult);
  elements.resetButton.addEventListener("click", () => resetSimulation());
  elements.infoButton.addEventListener("click", openModal);
  elements.modalClose.addEventListener("click", closeModal);
  elements.modalAction.addEventListener("click", closeModal);
  elements.infoModal.addEventListener("click", (event) => {
    if (event.target === elements.infoModal) closeModal();
  });
  elements.infoModal.addEventListener("keydown", trapModalFocus);
}

function init() {
  cacheElements();
  syncConfigLabels();
  updatePresetUI();
  bindEvents();
  resetSimulation();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
