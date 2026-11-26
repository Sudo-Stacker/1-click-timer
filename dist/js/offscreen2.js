//#region src/shared/offscreen.ts
/** The offscreen document's path inside the extension. */
var OFFSCREEN_DOCUMENT_PATH = "offscreen.html";
/** Addresses the offscreen document. */
var OFFSCREEN_TARGET = "offscreen";
/** Addresses the service worker. */
var WORKER_TARGET = "worker";
function hasTarget(value, target) {
	return typeof value === "object" && value !== null && value.target === target;
}
function isOffscreenMessage(value) {
	if (!hasTarget(value, "offscreen")) return false;
	const type = value.type;
	return type === "ring" || type === "stop";
}
function isRingEndedMessage(value) {
	return hasTarget(value, "worker") && value.type === "ring-ended";
}
//#endregion
export { isRingEndedMessage as a, isOffscreenMessage as i, OFFSCREEN_TARGET as n, WORKER_TARGET as r, OFFSCREEN_DOCUMENT_PATH as t };
