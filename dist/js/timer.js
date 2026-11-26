import { n as DEFAULT_CHIME, t as CHIME_OPTIONS } from "./chimes.js";
//#region src/shared/remainingColor.ts
/** Green: the timer has just started. */
var CALM = {
	r: 11,
	g: 128,
	b: 67
};
/** Orange: half the timer is left. */
var HALFWAY = {
	r: 232,
	g: 113,
	b: 10
};
/** Red: the time is up — the same ink the dial uses for its remaining sector. */
var URGENT = {
	r: 224,
	g: 32,
	b: 27
};
/** Grey: a paused timer is neither calm nor urgent. */
var PAUSED = {
	r: 107,
	g: 114,
	b: 128
};
/** The fraction of the timer that is left when the ramp passes through orange. */
var HALFWAY_POINT = .5;
function mix(from, to, amount) {
	return {
		r: Math.round(from.r + (to.r - from.r) * amount),
		g: Math.round(from.g + (to.g - from.g) * amount),
		b: Math.round(from.b + (to.b - from.b) * amount)
	};
}
function css({ r, g, b }) {
	return `rgb(${r}, ${g}, ${b})`;
}
/** The ramp's three stops, as CSS colours — the swatch's gradient is built from them. */
var REMAINING_CALM = css(CALM);
var REMAINING_HALFWAY = css(HALFWAY);
var REMAINING_URGENT = css(URGENT);
/** The grey a paused timer wears — the same ink `remainingColorFor` gives a pause. */
var REMAINING_PAUSED = css(PAUSED);
/** The colour as the fraction of the timer that is left runs 0…1 along the ramp. */
function badgeColorFor(fractionRemaining) {
	const fraction = Math.min(1, Math.max(0, fractionRemaining));
	if (fraction >= HALFWAY_POINT) return css(mix(HALFWAY, CALM, (fraction - HALFWAY_POINT) / (1 - HALFWAY_POINT)));
	return css(mix(URGENT, HALFWAY, fraction / HALFWAY_POINT));
}
/**
* The colour the remaining indicator wears for a whole timer: the ramp while it
* runs, the grey while it is paused, red once the time is up, and the calm green
* while it is idle. `fractionRemaining` is only read while running.
*/
function remainingColorFor(status, fractionRemaining) {
	switch (status) {
		case "running": return badgeColorFor(fractionRemaining);
		case "paused": return css(PAUSED);
		case "expired": return css(URGENT);
		default: return css(CALM);
	}
}
var MAX_SECONDS = 3600;
/** Clamps an arbitrary duration into the range the dial can represent. */
function clampSeconds(seconds) {
	if (!Number.isFinite(seconds)) return 0;
	return Math.min(MAX_SECONDS, Math.max(0, seconds));
}
/**
* Formats a duration as `M:SS` — the digital readout in the middle of the face.
* Counts down, so the last partial second shows as `0:00`.
*/
function formatClock(seconds) {
	const whole = Math.floor(clampSeconds(seconds));
	const minutes = Math.floor(whole / 60);
	const rest = whole % 60;
	return `${minutes}:${String(rest).padStart(2, "0")}`;
}
//#endregion
//#region src/app/lib/alarm.ts
/** The choices the settings screen offers, in display order. */
var ALARM_DURATION_OPTIONS = [
	{
		seconds: 5,
		label: "5 seconds"
	},
	{
		seconds: 10,
		label: "10 seconds"
	},
	{
		seconds: 30,
		label: "30 seconds"
	},
	{
		seconds: 60,
		label: "1 minute"
	},
	{
		seconds: 300,
		label: "5 minutes"
	}
];
function isAlarmSeconds(value) {
	return ALARM_DURATION_OPTIONS.some((option) => option.seconds === value);
}
//#endregion
//#region src/app/runtime/settings.ts
/**
* The settings the user can change (AGENTS.md "Settings"), and the contract the UI
* talks to about them.
*
* The store is deliberately separate from `TimerRuntime`: settings are user
* preferences that persist and sync, while timer state is the running countdown.
* Both follow the same `getState` / `subscribe` shape so the UI binds to them
* the same way.
*/
var THEME_MODES = [
	"light",
	"dark",
	"device"
];
var REMAINING_COLORS = [
	"gradient",
	"conic",
	"red",
	"green"
];
var DEFAULT_SETTINGS = {
	mode: "device",
	volume: 1,
	chime: DEFAULT_CHIME,
	alarmSeconds: 10,
	remaining: "conic"
};
/** The key settings live under, in `chrome.storage.sync` (local fallback). */
var SETTINGS_STORAGE_KEY = "settings";
/** Clamps an arbitrary value into the 0..1 volume range. */
function clampVolume(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SETTINGS.volume;
	return Math.min(1, Math.max(0, value));
}
function isThemeMode(value) {
	return typeof value === "string" && THEME_MODES.includes(value);
}
function isRemainingColor(value) {
	return typeof value === "string" && REMAINING_COLORS.includes(value);
}
function isChime(value) {
	return CHIME_OPTIONS.some((option) => option.id === value);
}
/** The stored alarm length, coerced onto the offered menu. */
function alarmSecondsOr(value) {
	return isAlarmSeconds(value) ? value : DEFAULT_SETTINGS.alarmSeconds;
}
/** Coerces anything read from storage into a complete, valid settings object. */
function normalizeSettings(raw) {
	const source = typeof raw === "object" && raw !== null ? raw : {};
	return {
		mode: isThemeMode(source.mode) ? source.mode : DEFAULT_SETTINGS.mode,
		volume: clampVolume(source.volume),
		chime: isChime(source.chime) ? source.chime : DEFAULT_SETTINGS.chime,
		alarmSeconds: alarmSecondsOr(source.alarmSeconds),
		remaining: isRemainingColor(source.remaining) ? source.remaining : DEFAULT_SETTINGS.remaining
	};
}
function createSettingsController(initial, persist) {
	let state = initial;
	const listeners = /* @__PURE__ */ new Set();
	function publish(next) {
		state = next;
		for (const listener of listeners) listener(state);
	}
	return {
		getState: () => state,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		update(patch) {
			const next = normalizeSettings({
				...state,
				...patch
			});
			publish(next);
			persist(next);
		},
		reset() {
			publish(DEFAULT_SETTINGS);
			persist(DEFAULT_SETTINGS);
		},
		receive(next) {
			publish(normalizeSettings(next));
		}
	};
}
//#endregion
//#region src/shared/surfaces.ts
/**
* Moving the extension's own tabs: focusing a surface that is already open, or
* opening it when it is not.
*
* Both the service worker (bringing the timer forward when the alarm rings) and
* the UI (the fullscreen control) need this, and both need it to *prefer an open
* tab over a new one* — so there is a single fullscreen view at a time
* (AGENTS.md "Full screen").
*
* `chrome.runtime.getContexts` reports the extension's own tabs with their
* `tabId` and `windowId` **without** the `tabs` permission — reading a tab's URL
* needs that permission, but reading our own contexts does not. Focusing a tab
* (`chrome.tabs.update`) and raising its window (`chrome.windows.update`) need no
* permission either.
*/
/** The fullscreen timer surface (AGENTS.md "Full screen"). */
var FULLSCREEN_PAGE = "fullscreen.html";
/** The timer surfaces, most prominent first, when one has to be chosen. */
var TIMER_PAGES = [FULLSCREEN_PAGE, "popup.html"];
/** Whether this context can move the extension's own tabs. */
function canMoveTabs() {
	return typeof chrome !== "undefined" && typeof chrome.runtime?.getContexts === "function" && typeof chrome.tabs?.update === "function";
}
/** The first open tab whose document is one of `pages`, if there is one. */
async function findSurfaceTab(pages) {
	const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
	for (const page of pages) {
		const url = chrome.runtime.getURL(page);
		const match = contexts.find((context) => context.documentUrl?.startsWith(url) && context.tabId >= 0);
		if (match !== void 0) return {
			tabId: match.tabId,
			windowId: match.windowId
		};
	}
	return null;
}
/**
* Brings `pages` to the front: focuses an open tab (preferring the first page)
* in whatever window it lives, raising that window too, or opens the first page
* when none is open. Returns `false` when there is no extension to move tabs in
* — the browser design preview — so the caller can fall back to `window.open`.
*/
async function revealSurface(pages) {
	if (!canMoveTabs()) return false;
	const existing = await findSurfaceTab(pages);
	if (existing !== null) {
		await chrome.tabs.update(existing.tabId, { active: true });
		if (existing.windowId >= 0 && typeof chrome.windows?.update === "function") await chrome.windows.update(existing.windowId, { focused: true });
		return true;
	}
	await chrome.tabs.create({ url: chrome.runtime.getURL(pages[0]) });
	return true;
}
//#endregion
//#region src/shared/timer.ts
/**
* The timer protocol shared by the service worker and the UI runtime.
*
* The persisted record is the single source of truth: it holds an absolute
* `endTime`, so the remaining time is always derived, never accumulated — which
* is what lets the timer survive service-worker termination (README "Manifest V3
* architecture"). The reducer here is pure, so the worker, the UI and the tests
* all agree on what an action does.
*/
/** The `chrome.storage.local` key the record lives under. */
var TIMER_STORAGE_KEY = "timerState";
/** Milliseconds spent with a countdown actively running, across all timers. */
var TOTAL_ELAPSED_KEY = "totalElapsedMs";
var IDLE_TIMER = {
	status: "idle",
	endTime: null,
	runningSince: null,
	remainingSeconds: 0,
	durationSeconds: 0,
	lastDurationSeconds: null,
	muted: false,
	ringUntil: null
};
var TIMER_ACTIONS = [
	"start",
	"pause",
	"resume",
	"togglePause",
	"reset",
	"restart",
	"toggleMute",
	"resetTotalElapsed"
];
function isTimerAction(value) {
	return typeof value === "string" && TIMER_ACTIONS.includes(value);
}
/**
* Whether a message (which may be anything broadcast across the extension's
* contexts) is a timer action for the worker to apply.
*/
function isTimerRequest(value) {
	return typeof value === "object" && value !== null && isTimerAction(value.action);
}
var STATUSES = [
	"idle",
	"running",
	"paused",
	"expired"
];
function numberOr(value, fallback) {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
/** Coerces anything read from storage into a valid record. */
function normalizeTimerRecord(raw) {
	const source = typeof raw === "object" && raw !== null ? raw : {};
	const status = STATUSES.includes(source.status) ? source.status : "idle";
	const endTime = typeof source.endTime === "number" && Number.isFinite(source.endTime) ? source.endTime : null;
	const resolvedStatus = status === "running" && endTime === null ? "paused" : status;
	const storedRunningSince = typeof source.runningSince === "number" && Number.isFinite(source.runningSince) ? source.runningSince : null;
	return {
		status: resolvedStatus,
		endTime: resolvedStatus === "running" ? endTime : null,
		runningSince: resolvedStatus !== "running" ? null : storedRunningSince ?? (endTime === null ? null : endTime - Math.max(0, numberOr(source.remainingSeconds, 0)) * 1e3),
		remainingSeconds: Math.max(0, numberOr(source.remainingSeconds, 0)),
		durationSeconds: Math.max(0, numberOr(source.durationSeconds, 0)),
		lastDurationSeconds: typeof source.lastDurationSeconds === "number" && Number.isFinite(source.lastDurationSeconds) ? source.lastDurationSeconds : null,
		muted: source.muted === true,
		ringUntil: typeof source.ringUntil === "number" && Number.isFinite(source.ringUntil) ? source.ringUntil : null
	};
}
/** The remaining seconds for a record at `now`. */
function remainingFrom(record, now) {
	if (record.status === "running" && record.endTime !== null) return Math.max(0, (record.endTime - now) / 1e3);
	return Math.max(0, record.remainingSeconds);
}
/** Milliseconds accrued in the current running interval, capped at timer expiry. */
function runningElapsedMs(record, now) {
	if (record.status !== "running" || record.runningSince === null || record.endTime === null) return 0;
	return Math.max(0, Math.min(now, record.endTime) - record.runningSince);
}
function isElapsed(record, now) {
	return record.status === "running" && remainingFrom(record, now) <= 0;
}
/** The record with a running timer that has run out moved to `expired`. */
function expireIfElapsed(record, now) {
	if (!isElapsed(record, now)) return record;
	return {
		...record,
		status: "expired",
		endTime: null,
		runningSince: null,
		remainingSeconds: 0
	};
}
function startRecord(record, seconds, now) {
	const duration = clampSeconds(seconds);
	if (duration <= 0) return {
		...IDLE_TIMER,
		muted: record.muted
	};
	return {
		status: "running",
		endTime: now + duration * 1e3,
		runningSince: now,
		remainingSeconds: duration,
		durationSeconds: duration,
		lastDurationSeconds: duration,
		muted: record.muted,
		ringUntil: null
	};
}
/** Applies a user action to the record. Pure: the caller persists the result. */
function reduceTimer(record, request, now) {
	switch (request.action) {
		case "start": return startRecord(record, request.seconds ?? 0, now);
		case "pause":
			if (record.status !== "running") return record;
			return {
				...record,
				status: "paused",
				endTime: null,
				runningSince: null,
				remainingSeconds: remainingFrom(record, now)
			};
		case "resume": {
			const remaining = remainingFrom(record, now);
			if (record.status !== "paused" || remaining <= 0) return record;
			return {
				...record,
				status: "running",
				endTime: now + remaining * 1e3,
				runningSince: now
			};
		}
		case "togglePause": return record.status === "running" ? reduceTimer(record, { action: "pause" }, now) : reduceTimer(record, { action: "resume" }, now);
		case "reset": return {
			...IDLE_TIMER,
			muted: record.muted
		};
		case "restart": return record.lastDurationSeconds === null ? record : startRecord(record, record.lastDurationSeconds, now);
		case "toggleMute": return {
			...record,
			muted: !record.muted
		};
		case "resetTotalElapsed": return {
			...record,
			runningSince: record.status === "running" ? now : null
		};
	}
}
//#endregion
export { formatClock as C, REMAINING_URGENT as D, REMAINING_PAUSED as E, remainingColorFor as O, clampSeconds as S, REMAINING_HALFWAY as T, isThemeMode as _, isTimerRequest as a, isAlarmSeconds as b, remainingFrom as c, TIMER_PAGES as d, revealSurface as f, createSettingsController as g, THEME_MODES as h, expireIfElapsed as i, runningElapsedMs as l, SETTINGS_STORAGE_KEY as m, TIMER_STORAGE_KEY as n, normalizeTimerRecord as o, DEFAULT_SETTINGS as p, TOTAL_ELAPSED_KEY as r, reduceTimer as s, IDLE_TIMER as t, FULLSCREEN_PAGE as u, normalizeSettings as v, REMAINING_CALM as w, MAX_SECONDS as x, ALARM_DURATION_OPTIONS as y };
