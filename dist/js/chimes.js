//#region src/app/lib/chimes.ts
var DEFAULT_CHIME = "chime";
/** The choices the settings screen offers, in display order. */
var CHIME_OPTIONS = [
	{
		id: "chime",
		label: "Chime"
	},
	{
		id: "beep",
		label: "Beep"
	},
	{
		id: "bell",
		label: "Bell"
	},
	{
		id: "silent",
		label: "Silent"
	}
];
var SINE = "sine";
var SQUARE = "square";
/** A motif per audible chime; `silent` has none. */
var MOTIFS = {
	beep: [{
		frequency: 880,
		offset: 0,
		duration: .12,
		type: SQUARE,
		gain: .25
	}, {
		frequency: 880,
		offset: .2,
		duration: .12,
		type: SQUARE,
		gain: .25
	}],
	chime: [
		{
			frequency: 659,
			offset: 0,
			duration: .9,
			type: SINE,
			gain: .3
		},
		{
			frequency: 988,
			offset: .12,
			duration: .9,
			type: SINE,
			gain: .25
		},
		{
			frequency: 1319,
			offset: .24,
			duration: 1,
			type: SINE,
			gain: .2
		}
	],
	bell: [
		{
			frequency: 523,
			offset: 0,
			duration: 1.6,
			type: SINE,
			gain: .35
		},
		{
			frequency: 1047,
			offset: 0,
			duration: 1.2,
			type: SINE,
			gain: .18
		},
		{
			frequency: 1568,
			offset: 0,
			duration: .9,
			type: SINE,
			gain: .1
		}
	]
};
/** How long one pass of the motif lasts, plus a beat before it repeats. */
function motifPeriod(motif) {
	return Math.max(...motif.map((note) => note.offset + note.duration)) + .6;
}
var audioContext = null;
/** The shared audio context, created on first use. */
function context() {
	if (typeof window === "undefined") return null;
	if (!audioContext) audioContext = new AudioContext();
	return audioContext;
}
/**
* Resumes the audio context from a user gesture. Browsers start it suspended,
* so the alarm has to be primed by a real interaction before the timer can ring.
*/
function primeAudio() {
	const ctx = context();
	if (ctx && ctx.state === "suspended") ctx.resume();
}
function scheduleNote(ctx, destination, note) {
	const start = ctx.currentTime + note.offset;
	const stop = start + note.duration;
	const oscillator = ctx.createOscillator();
	oscillator.type = note.type;
	oscillator.frequency.value = note.frequency;
	const envelope = ctx.createGain();
	envelope.gain.setValueAtTime(0, start);
	envelope.gain.linearRampToValueAtTime(note.gain, start + .01);
	envelope.gain.exponentialRampToValueAtTime(1e-4, stop);
	oscillator.connect(envelope).connect(destination);
	oscillator.start(start);
	oscillator.stop(stop + .05);
}
/** Opens an output for one chime, scaled by `volume`, ready to receive notes. */
function openOutput(ctx, volume) {
	const master = ctx.createGain();
	master.gain.value = Math.min(1, Math.max(0, volume));
	master.connect(ctx.destination);
	return master;
}
/**
* Starts ringing `chime` at `volume` (0..1), repeating until the returned
* function is called. A silent chime — or zero volume — rings nothing.
*/
function startChime(chime, volume) {
	if (chime === "silent" || volume <= 0) return () => {};
	const ctx = context();
	if (!ctx) return () => {};
	ctx.resume();
	const master = openOutput(ctx, volume);
	const motif = MOTIFS[chime];
	const ring = () => {
		for (const note of motif) scheduleNote(ctx, master, note);
	};
	ring();
	const timer = setInterval(ring, motifPeriod(motif) * 1e3);
	return () => {
		clearInterval(timer);
		master.gain.setTargetAtTime(0, ctx.currentTime, .02);
		setTimeout(() => master.disconnect(), 200);
	};
}
/** Plays a single pass of a chime, for the settings screen's preview button. */
function previewChime(chime, volume) {
	if (chime === "silent" || volume <= 0) return;
	const ctx = context();
	if (!ctx) return;
	ctx.resume();
	const master = openOutput(ctx, volume);
	for (const note of MOTIFS[chime]) scheduleNote(ctx, master, note);
	setTimeout(() => master.disconnect(), (motifPeriod(MOTIFS[chime]) + .5) * 1e3);
}
//#endregion
export { startChime as a, primeAudio as i, DEFAULT_CHIME as n, previewChime as r, CHIME_OPTIONS as t };
