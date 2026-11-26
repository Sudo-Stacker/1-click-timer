import "./modulepreload-polyfill.js";
import { a as startChime } from "./chimes.js";
import { i as isOffscreenMessage, r as WORKER_TARGET } from "./offscreen2.js";
//#region src/offscreen/offscreen.ts
/**
* The offscreen document: the extension's only source of alarm audio.
*
* An MV3 service worker has no DOM and no `AudioContext`, so it cannot play the
* chime itself. This hidden page is created for that alone — its reason is
* `AUDIO_PLAYBACK` — and it plays the same synthesised chime the settings screen
* previews (`app/lib/chimes.ts`). It stops on its own after the requested number
* of seconds and tells the worker, so the worker can drop the alert icon without
* anything having to wake on a schedule.
*/
var stopRing = null;
var ringTimeout = null;
function silence() {
	stopRing?.();
	stopRing = null;
	if (ringTimeout !== null) {
		window.clearTimeout(ringTimeout);
		ringTimeout = null;
	}
}
function reportEnded() {
	const message = {
		target: WORKER_TARGET,
		type: "ring-ended"
	};
	chrome.runtime.sendMessage(message).catch(() => {});
}
chrome.runtime.onMessage.addListener((message) => {
	if (!isOffscreenMessage(message)) return;
	if (message.type === "stop") {
		silence();
		return;
	}
	silence();
	stopRing = startChime(message.chime, message.volume);
	ringTimeout = window.setTimeout(() => {
		ringTimeout = null;
		silence();
		reportEnded();
	}, message.seconds * 1e3);
});
//#endregion
