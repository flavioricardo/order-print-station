const EVERY = 5000;

/** Two short beeps every 5 s while on. unlock() must run inside a tap. */
export function createAlarm() {
	let audio = null;
	let timer = null;
	const beep = () => {
		if (audio?.state !== 'running') return;
		for (const delay of [0, 0.25]) {
			const at = audio.currentTime + delay;
			const tone = audio.createOscillator();
			const volume = audio.createGain();
			tone.frequency.value = 880;
			volume.gain.setValueAtTime(0.3, at);
			volume.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
			tone.connect(volume).connect(audio.destination);
			tone.start(at);
			tone.stop(at + 0.2);
		}
	};
	return {
		unlock() {
			audio ??= new AudioContext();
			audio.resume();
		},
		set(on) {
			if (on === Boolean(timer)) return;
			clearInterval(timer);
			timer = null;
			if (on) {
				beep();
				timer = setInterval(beep, EVERY);
			}
		},
	};
}
