// Sound: synthesised sliding rumble, sweeping hiss, stone clicks, score
// chime (WebAudio oscillators + filtered noise), layered with three CC0
// samples from the local SFX Kit library (impact-heavy / confetti / shimmer,
// loudness-matched, peak <= -3dBTP) for the big broadcast moments. Samples
// load lazily and every cue falls back to synthesis if a file is missing.
let ac = null, master = null, slideGain = null, sweepGain = null;
export let muted = false;

function ensure() {
  if (ac) return true;
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ac.destination);
    const noise = noiseSource();
    const slideFilter = ac.createBiquadFilter();
    slideFilter.type = 'lowpass'; slideFilter.frequency.value = 320;
    slideGain = ac.createGain(); slideGain.gain.value = 0;
    noise.connect(slideFilter).connect(slideGain).connect(master);
    const hiss = noiseSource();
    const hissFilter = ac.createBiquadFilter();
    hissFilter.type = 'bandpass'; hissFilter.frequency.value = 2600; hissFilter.Q.value = 0.7;
    sweepGain = ac.createGain(); sweepGain.gain.value = 0;
    hiss.connect(hissFilter).connect(sweepGain).connect(master);
  } catch { return false; }
  return true;
}
function noiseSource() {
  const len = ac.sampleRate * 2;
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource();
  src.buffer = buf; src.loop = true; src.start();
  return src;
}
export function unlockAudio() { if (ensure() && ac.state === 'suspended') ac.resume(); }
export function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.5;
  return muted;
}
// Continuous loops driven by game state each frame.
export function setSlideLevel(speed) {
  if (!ac || !slideGain) return;
  const v = Math.min(0.16, speed / 4200);
  slideGain.gain.setTargetAtTime(v, ac.currentTime, 0.08);
}
export function setSweepLevel(on) {
  if (!ac || !sweepGain) return;
  sweepGain.gain.setTargetAtTime(on ? 0.1 : 0, ac.currentTime, 0.05);
}
function tone(freq, dur, type = 'sine', vol = 0.2, delay = 0, slideTo = 0) {
  if (!ensure()) return;
  const t = ac.currentTime + delay;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}
export const sndThrow = () => tone(300, 0.35, 'sine', 0.12, 0, 90);
export const sndClick = impact => {
  const v = Math.min(0.5, 0.08 + impact / 500);
  tone(1900 + Math.random() * 500, 0.07, 'triangle', v);
  tone(640, 0.1, 'sine', v * 0.7);
};
export const sndScore = good => {
  const notes = good ? [523, 659, 784, 1047] : [392, 330, 262];
  notes.forEach((f, i) => tone(f, 0.32, 'triangle', 0.2, i * 0.11));
};
export const sndButton = () => tone(740, 0.08, 'triangle', 0.15);
export const sndHogged = () => tone(220, 0.3, 'sawtooth', 0.08, 0, 140);

// CC0 sample layer (SFX Kit). Decoded once on first use; small pitch
// variation per play so repeated cues never sound stamped out.
const samples = {};
function playSample(name, vol = 0.6) {
  if (!ensure()) return false;
  const entry = samples[name];
  if (entry === 'loading' || entry === 'failed') return false;
  if (!entry) {
    samples[name] = 'loading';
    fetch(`assets/sfx-${name}.mp3`)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(buf => ac.decodeAudioData(buf))
      .then(decoded => { samples[name] = decoded; })
      .catch(() => { samples[name] = 'failed'; });
    return false;
  }
  const src = ac.createBufferSource();
  src.buffer = entry;
  src.playbackRate.value = 0.96 + Math.random() * 0.08;
  const g = ac.createGain(); g.gain.value = vol;
  src.connect(g).connect(master);
  src.start();
  return true;
}
export const sndBigHit = () => { if (!playSample('impact', 0.85)) sndClick(320); };
export const sndConfetti = () => { if (!playSample('confetti', 0.55)) sndScore(true); };
export const sndGroove = () => { if (!playSample('shimmer', 0.5)) tone(1568, 0.4, 'sine', 0.1, 0, 2093); };
