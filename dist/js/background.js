import { O as remainingColorFor, a as isTimerRequest, c as remainingFrom, d as TIMER_PAGES, f as revealSurface, i as expireIfElapsed, l as runningElapsedMs, m as SETTINGS_STORAGE_KEY, n as TIMER_STORAGE_KEY, o as normalizeTimerRecord, p as DEFAULT_SETTINGS, r as TOTAL_ELAPSED_KEY, s as reduceTimer, v as normalizeSettings } from "./timer.js";
import { a as isRingEndedMessage, n as OFFSCREEN_TARGET, t as OFFSCREEN_DOCUMENT_PATH } from "./offscreen2.js";
//#region src/shared/icons.ts
/** The folder holding the icons, relative to the extension root. */
var ICON_DIRECTORY = "images";
function iconFileName(size) {
	return `icon${size}.png`;
}
/** An icon's path inside the extension, e.g. `images/icon128.png`. */
function iconPathFor(size) {
	return `${ICON_DIRECTORY}/${iconFileName(size)}`;
}
function alertIconFileName(size) {
	return `icon-alert${size}.png`;
}
/** An alert icon's path inside the extension, e.g. `images/icon-alert19.png`. */
function alertIconPathFor(size) {
	return `${ICON_DIRECTORY}/${alertIconFileName(size)}`;
}
//#endregion
//#region src/background/alarm.ts
/** Whether the alarm is sounding right now: expired, un-muted, inside the ring. */
function ringingNow(record, now) {
	if (record.status !== "expired" || record.muted) return false;
	return record.ringUntil !== null && now < record.ringUntil;
}
/** The toolbar icon the record calls for at `now`. */
function toolbarIconFor(record, now) {
	return ringingNow(record, now) ? "alert" : "normal";
}
//#endregion
//#region src/background/badge.ts
/**
* The toolbar badge (AGENTS.md "Features").
*
* Chrome wakes an MV3 service worker about once a minute at best, so a badge
* that counted seconds would drift and flicker; the badge therefore shows whole
* remaining minutes only. Its colour comes from `shared/remainingColor.ts` — the
* same function the dial uses — so the badge and the dial always read the same
* moment the same way.
*
* Pure and free of `chrome.*`: the worker only applies the plan, and the unit
* project (`npm test`) can exercise it directly.
*/
/** Whole minutes left, floored: 1:05 left shows as `1` (AGENTS.md "Features"). */
function badgeMinutesFor(remainingSeconds) {
	return Math.floor(Math.max(0, remainingSeconds) / 60);
}
/** The badge a record shows at `remainingSeconds`; `''` text clears it. */
function badgePlanFor(record, remainingSeconds) {
	const fraction = record.durationSeconds > 0 ? remainingSeconds / record.durationSeconds : 0;
	const color = remainingColorFor(record.status, fraction);
	switch (record.status) {
		case "running":
		case "paused": return {
			text: String(badgeMinutesFor(remainingSeconds)),
			color
		};
		default: return {
			text: "",
			color
		};
	}
}
//#endregion
//#region src/background/index.ts
/**
* 1-click timer — Manifest V3 service worker.
*
* The worker is the single writer of the timer record in `chrome.storage.local`:
* it applies every UI action, schedules the alarms, paints the toolbar badge and
* raises the "time is up" notification. It also owns the alarm sound, played by
* an offscreen document because an MV3 worker has no audio output of its own —
* that is what lets the alarm ring with no timer surface open (AGENTS.md
* "Notification"). The worker is woken by the ring's end, so the alert icon and
* the sound stay in step without anything polling.
*/
var LOG_PREFIX = "[1-click-timer:sw]";
var TICK_ALARM = "1ct-tick";
var TIMEUP_ALARM = "1ct-timeup";
var NOTIFICATION_ID = "1ct-timeup";
/** 30 s is the shortest repeating alarm Chrome allows; the badge is minute-accurate. */
var TICK_PERIOD_MINUTES = .5;
var BASE_TITLE = "1-click timer";
var OFFSCREEN_URL = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
/**
* The toolbar icon, in both the 1x and the 2x size, so Chrome picks the file
* that matches the display instead of scaling the small one.
*
* The paths are absolute: `setIcon` rejects a path relative to the install
* directory with "Failed to fetch" when the extension is loaded unpacked, even
* though the same file fetches fine from the worker.
*/
var TOOLBAR_ICON = {
	19: chrome.runtime.getURL(iconPathFor(19)),
	38: chrome.runtime.getURL(iconPathFor(38))
};
/** The toolbar art shown while the alarm is sounding (AGENTS.md "Notification"). */
var ALERT_ICON = {
	19: chrome.runtime.getURL(alertIconPathFor(19)),
	38: chrome.runtime.getURL(alertIconPathFor(38))
};
/** The icon the "time is up" notification carries. */
var NOTIFICATION_ICON = iconPathFor(128);
/**
* The "time is up" notification's action buttons, each with the timer action its
* click applies. Chrome allows at most two. The order here is the order the OS
* lays them out, and the `buttonIndex` `onButtonClicked` reports
* (AGENTS.md "Notification").
*/
var NOTIFICATION_BUTTONS = [{
	title: "Stop",
	action: "reset"
}, {
	title: "Restart",
	action: "restart"
}];
async function readRecord() {
	return normalizeTimerRecord((await chrome.storage.local.get(TIMER_STORAGE_KEY))[TIMER_STORAGE_KEY]);
}
async function writeRecord(record, totalElapsedMs) {
	const values = { [TIMER_STORAGE_KEY]: record };
	if (totalElapsedMs !== void 0) values[TOTAL_ELAPSED_KEY] = totalElapsedMs;
	await chrome.storage.local.set(values);
}
async function writeTransition(current, next, now) {
	if (current.status !== "running" || current.runningSince === next.runningSince) {
		await writeRecord(next);
		return;
	}
	const total = (await chrome.storage.local.get(TOTAL_ELAPSED_KEY))[TOTAL_ELAPSED_KEY];
	await writeRecord(next, (typeof total === "number" && Number.isFinite(total) ? Math.max(0, total) : 0) + runningElapsedMs(current, now));
}
/**
* The user's settings, read from `chrome.storage.sync` with the `local` fallback
* the settings screen writes to (`chromeSettings.ts`). The worker only needs
* these for the alarm: which chime, how loud, and how long it rings.
*/
async function readSettings() {
	try {
		const synced = await chrome.storage.sync.get(SETTINGS_STORAGE_KEY);
		if (synced["settings"] !== void 0) return normalizeSettings(synced[SETTINGS_STORAGE_KEY]);
	} catch (error) {
		console.warn(LOG_PREFIX, "sync settings read failed:", error.message);
	}
	try {
		return normalizeSettings((await chrome.storage.local.get(SETTINGS_STORAGE_KEY))[SETTINGS_STORAGE_KEY]);
	} catch {
		return DEFAULT_SETTINGS;
	}
}
/** Whether the alarm should be audible for an expired record under `settings`. */
function alarmWanted(record, settings) {
	return record.status === "expired" && !record.muted && settings.chime !== "silent" && settings.volume > 0;
}
/** Clears `ringUntil` from any record that is not ringing (muted or not expired). */
function disarmRing(record) {
	if (record.status === "expired" && !record.muted) return record;
	return record.ringUntil === null ? record : {
		...record,
		ringUntil: null
	};
}
function setBadge(text) {
	chrome.action.setBadgeText({ text }).catch((error) => {
		console.warn(LOG_PREFIX, "setBadgeText failed:", error.message);
	});
}
function setBadgeColor(color) {
	chrome.action.setBadgeBackgroundColor({ color }).catch((error) => {
		console.warn(LOG_PREFIX, "setBadgeBackgroundColor failed:", error.message);
	});
}
function setTitle(title) {
	chrome.action.setTitle({ title }).catch((error) => {
		console.warn(LOG_PREFIX, "setTitle failed:", error.message);
	});
}
function setToolbarIcon(icon) {
	chrome.action.setIcon({ path: icon === "alert" ? ALERT_ICON : TOOLBAR_ICON }).catch((error) => {
		console.warn(LOG_PREFIX, "setIcon failed:", error.message);
	});
}
function formatMMSS(seconds) {
	const total = Math.max(0, Math.round(seconds));
	const minutes = Math.floor(total / 60);
	const rest = total % 60;
	return `${minutes}:${String(rest).padStart(2, "0")}`;
}
/** The elapsed period, phrased for the notification (AGENTS.md "Notification"). */
function describeDuration(seconds) {
	const total = Math.max(0, Math.round(seconds));
	if (total < 60) return `${total} seconds`;
	const minutes = Math.floor(total / 60);
	const rest = total % 60;
	const minuteLabel = `${minutes} minute${minutes === 1 ? "" : "s"}`;
	return rest === 0 ? minuteLabel : `${minuteLabel} ${rest} seconds`;
}
/**
* Paints the toolbar badge — text and colour from `badge.ts`, the icon from
* `alarm.ts` — and the title that goes with it.
*/
function describeBadge(record, remaining) {
	const badge = badgePlanFor(record, remaining);
	setBadge(badge.text);
	setBadgeColor(badge.color);
	setToolbarIcon(toolbarIconFor(record, Date.now()));
	switch (record.status) {
		case "running":
			setTitle(formatMMSS(remaining));
			return;
		case "paused":
			setTitle(`Paused · ${formatMMSS(remaining)}`);
			return;
		case "expired":
			setTitle(ringingNow(record, Date.now()) ? "Alarm ringing — open the timer to stop it" : "Time is up");
			return;
		default: setTitle(BASE_TITLE);
	}
}
async function updateBadge(record) {
	const now = Date.now();
	const resolved = expireIfElapsed(record, now);
	describeBadge(resolved, remainingFrom(resolved, now));
}
async function syncAlarms(record) {
	await chrome.alarms.clear(TICK_ALARM);
	await chrome.alarms.clear(TIMEUP_ALARM);
	if (record.status === "running" && record.endTime !== null) {
		await chrome.alarms.create(TIMEUP_ALARM, { when: record.endTime });
		await chrome.alarms.create(TICK_ALARM, { periodInMinutes: TICK_PERIOD_MINUTES });
	}
}
/**
* Set synchronously when a notification button is pressed. The press dismisses
* the notice, which fires `onClosed` right after `onButtonClicked`; this flag
* keeps that close from also running the close handler — which would, for
* Restart, immediately undo the timer the button just started. Reset when a
* fresh notice is raised.
*/
var notificationButtonHandled = false;
function notifyElapsed(record, ring) {
	notificationButtonHandled = false;
	chrome.notifications.create(NOTIFICATION_ID, {
		type: "basic",
		iconUrl: chrome.runtime.getURL(NOTIFICATION_ICON),
		title: BASE_TITLE,
		message: `Time is up — ${describeDuration(record.durationSeconds)}.`,
		priority: 2,
		requireInteraction: true,
		buttons: NOTIFICATION_BUTTONS.map(({ title }) => ({ title })),
		silent: ring
	}).catch((error) => {
		console.warn(LOG_PREFIX, "notification failed:", error.message);
	});
}
function clearNotification() {
	chrome.notifications.clear(NOTIFICATION_ID).catch((error) => {
		console.warn(LOG_PREFIX, "notification clear failed:", error.message);
	});
}
/**
* How long to wait before closing the offscreen document after silencing it.
* Long enough for the chime's own fade to finish (`chimes.ts` fades the master
* gain out over ~200 ms), because tearing the document down mid-fade clicks.
*/
var OFFSCREEN_CLOSE_DELAY_MS = 300;
var creatingOffscreen = null;
async function hasOffscreenDocument() {
	return (await chrome.runtime.getContexts({
		contextTypes: ["OFFSCREEN_DOCUMENT"],
		documentUrls: [OFFSCREEN_URL]
	})).length > 0;
}
/** Creates the alarm's offscreen document if it is not already open. */
async function ensureOffscreenDocument() {
	if (await hasOffscreenDocument()) return;
	if (creatingOffscreen === null) creatingOffscreen = chrome.offscreen.createDocument({
		url: OFFSCREEN_DOCUMENT_PATH,
		reasons: ["AUDIO_PLAYBACK"],
		justification: "Play the alarm chime when the countdown ends, even with no timer surface open."
	});
	try {
		await creatingOffscreen;
	} finally {
		creatingOffscreen = null;
	}
}
/** Tells the offscreen document to ring out the record's remaining ring time. */
async function startRing(record, settings) {
	if (record.ringUntil === null) return;
	const seconds = Math.max(1, Math.round((record.ringUntil - Date.now()) / 1e3));
	try {
		await ensureOffscreenDocument();
		const message = {
			target: OFFSCREEN_TARGET,
			type: "ring",
			chime: settings.chime,
			volume: settings.volume,
			seconds
		};
		await chrome.runtime.sendMessage(message);
	} catch (error) {
		console.warn(LOG_PREFIX, "could not start the alarm:", error.message);
	}
}
/**
* Closes the offscreen document once the chime's fade has finished, so the
* extension is not left holding an audio-capable page after the alarm is done.
* A document that outlives its ring only lingers: Chrome keeps an
* `AUDIO_PLAYBACK` document for 30 s without audio, and the page's own ring-end
* timer would wake the worker for a ring that is already over.
*/
function scheduleOffscreenClose() {
	setTimeout(() => {
		chrome.offscreen.closeDocument().catch(() => {});
	}, OFFSCREEN_CLOSE_DELAY_MS);
}
/**
* Silences the alarm and schedules the offscreen document to close, so the
* extension is idle once the alarm has been acknowledged.
*/
async function stopRing() {
	try {
		if (!await hasOffscreenDocument()) return;
		const message = {
			target: OFFSCREEN_TARGET,
			type: "stop"
		};
		await chrome.runtime.sendMessage(message);
	} catch (error) {
		console.warn(LOG_PREFIX, "could not stop the alarm:", error.message);
	}
	scheduleOffscreenClose();
}
/**
* Brings a timer surface to the front so the user can see what is ringing:
* focus the fullscreen tab if one is open (or a popup opened as a tab), and only
* open the fullscreen page when neither is (AGENTS.md "Full screen").
*/
async function bringSurfaceForward() {
	try {
		await revealSurface(TIMER_PAGES);
	} catch (error) {
		console.warn(LOG_PREFIX, "could not bring a timer surface forward:", error.message);
	}
}
/**
* Guards against two triggers noticing the same expiry at once. The timeup
* alarm and the periodic tick can both see the timer run out, and each handler
* runs across `await`s, so without this the expiry would be handled twice — two
* notifications and two tabs.
*/
var handlingTimeup = false;
async function handleTimeup() {
	if (handlingTimeup) return;
	handlingTimeup = true;
	try {
		const now = Date.now();
		const stored = await readRecord();
		if (stored.status !== "running") return;
		const expired = expireIfElapsed(stored, now);
		if (expired.status !== "expired") {
			await syncAlarms(expired);
			await updateBadge(expired);
			return;
		}
		const settings = await readSettings();
		const ring = alarmWanted(expired, settings);
		const record = {
			...expired,
			ringUntil: ring ? now + settings.alarmSeconds * 1e3 : null
		};
		console.log(LOG_PREFIX, `time up after ${record.durationSeconds}s`);
		await writeTransition(stored, record, now);
		await syncAlarms(record);
		notifyElapsed(record, ring);
		if (ring) {
			await startRing(record, settings);
			await bringSurfaceForward();
		}
		await updateBadge(record);
	} finally {
		handlingTimeup = false;
	}
}
async function handleTick() {
	const record = await readRecord();
	if (record.status === "running" && remainingFrom(record, Date.now()) <= 0) {
		await handleTimeup();
		return;
	}
	await updateBadge(record);
}
/** The offscreen document finished its ring on its own: drop the alert. */
async function handleRingEnded() {
	const record = await readRecord();
	scheduleOffscreenClose();
	if (record.ringUntil === null) return;
	const next = {
		...record,
		ringUntil: null
	};
	await writeRecord(next);
	await updateBadge(next);
}
/**
* Acknowledges the alarm: apply `action` to the expired timer, silence the sound
* and dismiss the notice. Stop (and simply closing the notification) resets the
* timer, so it never rings again for a timer already acknowledged; Restart runs
* the last duration again. Either way the ring is stopped immediately.
*/
async function resolveAlarm(action) {
	const next = disarmRing(reduceTimer(await readRecord(), { action }, Date.now()));
	await writeRecord(next);
	await syncAlarms(next);
	await stopRing();
	clearNotification();
	await updateBadge(next);
}
async function applyAction(request) {
	const now = Date.now();
	const stored = await readRecord();
	if (request.action === "resetTotalElapsed") {
		const next = stored.status === "running" ? {
			...stored,
			runningSince: now
		} : stored;
		await writeRecord(next, 0);
		await syncAlarms(next);
		await updateBadge(next);
		return;
	}
	const current = expireIfElapsed(stored, now);
	const next = disarmRing(reduceTimer(current, request, now));
	await writeTransition(stored, next, now);
	await syncAlarms(next);
	if (next.status === "expired") {
		if (next.ringUntil === null) await stopRing();
	} else if (current.status === "expired") {
		await stopRing();
		clearNotification();
	}
	await updateBadge(next);
}
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
	if (isRingEndedMessage(message)) {
		handleRingEnded();
		return false;
	}
	if (!isTimerRequest(message)) return false;
	(async () => {
		try {
			await applyAction(message);
			sendResponse({ ok: true });
		} catch (error) {
			const failure = error;
			console.error(LOG_PREFIX, "ERROR:", failure.message, failure.stack);
			sendResponse({
				ok: false,
				error: failure.message
			});
		}
	})();
	return true;
});
chrome.alarms.onAlarm.addListener((alarm) => {
	console.log(LOG_PREFIX, "alarm fired:", alarm.name);
	if (alarm.name === TIMEUP_ALARM) handleTimeup();
	else if (alarm.name === TICK_ALARM) handleTick();
});
chrome.notifications.onClicked.addListener(() => {
	console.log(LOG_PREFIX, "notification clicked → bring the timer forward");
	bringSurfaceForward();
});
chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
	if (notificationId !== NOTIFICATION_ID) return;
	const button = NOTIFICATION_BUTTONS[buttonIndex];
	if (button === void 0) return;
	notificationButtonHandled = true;
	console.log(LOG_PREFIX, `notification button → ${button.title}`);
	resolveAlarm(button.action);
});
chrome.notifications.onClosed.addListener((notificationId, byUser) => {
	if (notificationId !== NOTIFICATION_ID) return;
	if (notificationButtonHandled) {
		notificationButtonHandled = false;
		return;
	}
	if (!byUser) return;
	console.log(LOG_PREFIX, "notification dismissed → stop the alarm and reset");
	resolveAlarm("reset");
});
async function startup() {
	console.log(LOG_PREFIX, "START");
	const now = Date.now();
	const stored = await readRecord();
	const resolved = expireIfElapsed(stored, now);
	if (stored.status === "running" && resolved.status === "expired") {
		console.log(LOG_PREFIX, "timer ran out while the worker was asleep");
		await handleTimeup();
		return;
	}
	const record = disarmRing(resolved);
	await writeRecord(record);
	await syncAlarms(record);
	if (ringingNow(record, now)) await startRing(record, await readSettings());
	else if (record.status === "expired") await stopRing();
	await updateBadge(record);
}
startup();
//#endregion
