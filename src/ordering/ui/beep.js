// Short two tone chime for new orders, via WebAudio. Browsers only allow sound after a user gesture, so call
// primeAudio() from a click (for example the sound toggle or the PIN unlock). Every call is safe: when audio is
// unavailable or blocked, beep() just returns false.

let ctx = null;

function context() {
  if (ctx) return ctx;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Call from a user gesture so later beeps are allowed. Returns true when audio is ready. */
export async function primeAudio() {
  const c = context();
  if (!c) return false;
  try {
    if (c.state === 'suspended') await c.resume();
    return c.state === 'running';
  } catch {
    return false;
  }
}

function tone(c, freq, start, length, volume) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + length + 0.02);
}

export function beep({ volume = 0.18 } = {}) {
  const c = context();
  if (!c || c.state !== 'running') return false;
  try {
    const t = c.currentTime;
    tone(c, 880, t, 0.16, volume);
    tone(c, 1318, t + 0.17, 0.22, volume);
    return true;
  } catch {
    return false;
  }
}
