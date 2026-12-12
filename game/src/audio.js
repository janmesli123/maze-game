// Sound with no assets: a tiny WebAudio synth for pickups, gates, the compass and the
// finish, plus a soft lantern crackle under it all. Everything is generated, so the game
// still loads nothing from the network. Browsers require a gesture before audio starts,
// so the context is created lazily on the first interaction.

export function createAudio() {
  let context = null;
  let master = null;
  let muted = false;

  function ensure() {
    if (context) {
      if (context.state === 'suspended') context.resume();
      return true;
    }
    const Factory = window.AudioContext || window.webkitAudioContext;
    if (!Factory) return false;
    context = new Factory();
    master = context.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(context.destination);
    startCrackle();
    return true;
  }

  /** A low, slow-breathing noise bed: the lantern flame and night air. */
  function startCrackle() {
    const seconds = 2;
    const buffer = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = last * 0.97 + white * 0.03; // brown-ish rumble
      data[i] = last * 2.4;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    const gain = context.createGain();
    gain.gain.value = 0.05;
    const lfo = context.createOscillator();
    lfo.frequency.value = 0.13;
    const lfoGain = context.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain).connect(gain.gain);
    source.connect(filter).connect(gain).connect(master);
    source.start();
    lfo.start();
  }

  function tone(freq, { type = 'sine', seconds = 0.18, gain = 0.16, slideTo = null, delay = 0 } = {}) {
    if (!ensure()) return;
    const at = context.currentTime + delay;
    const osc = context.createOscillator();
    const amp = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + seconds);
    amp.gain.setValueAtTime(0, at);
    amp.gain.linearRampToValueAtTime(gain, at + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    osc.connect(amp).connect(master);
    osc.start(at);
    osc.stop(at + seconds + 0.05);
  }

  function thud(freq = 90, seconds = 0.14, gain = 0.2) {
    tone(freq, { type: 'triangle', seconds, gain, slideTo: freq * 0.55 });
  }

  return {
    unlock: ensure,
    get muted() { return muted; },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    /** Play the sound for one world event. */
    play(event) {
      switch (event.type) {
        case 'ember': tone(880, { seconds: 0.16, gain: 0.12, slideTo: 1320 }); break;
        case 'oil': tone(520, { type: 'triangle', seconds: 0.3, gain: 0.14, slideTo: 780 }); break;
        case 'key':
          tone(1175, { seconds: 0.14, gain: 0.12 });
          tone(1568, { seconds: 0.22, gain: 0.12, delay: 0.09 });
          break;
        case 'gate': thud(70, 0.35, 0.26); tone(196, { type: 'square', seconds: 0.2, gain: 0.05 }); break;
        case 'bump': thud(110, 0.08, 0.07); break;
        case 'compass': tone(1568, { seconds: 0.5, gain: 0.08, slideTo: 2093 }); break;
        case 'clear':
          [523, 659, 784, 1047].forEach((freq, i) => tone(freq, { seconds: 0.34, gain: 0.14, delay: i * 0.11 }));
          break;
        case 'over':
          [392, 330, 262].forEach((freq, i) => tone(freq, { type: 'triangle', seconds: 0.4, gain: 0.14, delay: i * 0.16 }));
          break;
        default: break;
      }
    },
  };
}
