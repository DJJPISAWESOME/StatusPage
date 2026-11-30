const labels = {
  operational: 'operational',
  degraded: 'degraded',
  outage: 'an outage',
  maintenance: 'maintenance',
  unknown: 'unconfirmed'
};
export const tones = {
  operational: [523, 659, 784],
  degraded: [440, 349],
  outage: [330, 220, 330],
  maintenance: [392, 494],
  unknown: [294, 262]
};
export function spokenChange(change) {
  return `${change.name}. Status changed from ${labels[change.from] || 'unconfirmed'} to ${labels[change.to] || 'unconfirmed'}.`;
}
// Voice names vary by browser and OS; only rank voices actually exposed by the device.
export function preferredAlertVoice(voices = []) {
  const score = voice => {
    const lang = voice.lang.toLowerCase().replaceAll('_', '-'),
      name = voice.name;
    const quality = /natural|neural|premium|enhanced/i.test(name) ? 300 : /google/i.test(name) ? 200 : 0;
    return quality + (lang === 'en-us' ? 50 : 0) + (voice.default ? 10 : 0);
  };
  return (
    voices.filter(voice => /^en(?:[-_]|$)/i.test(voice.lang)).sort((a, b) => score(b) - score(a))[0] || null
  );
}
// Breaking news theme: an original network-news fanfare in D major at 132 beats a minute.
// A trumpet-like melody rising in fourths over driving staccato strings, a D, G, A, D
// progression in the low brass, timpani on the strong beats, a roll and reverse cymbal into a
// full D-major final chord. Brass and strings are doubled, detuned saw waves through filters.
const BEAT = 60 / 132;
const NOTE = {
  G1: 49,
  A1: 55,
  D2: 73.4,
  G2: 98,
  A2: 110,
  B2: 123.5,
  D3: 146.8,
  E3: 164.8,
  Fs3: 185,
  G3: 196,
  A3: 220,
  B3: 246.9,
  Cs4: 277.2,
  D4: 293.7,
  E4: 329.6,
  Fs4: 370,
  G4: 392,
  A4: 440,
  D5: 587.3,
  E5: 659.3
};
// Brass: three detuned saws whose filter blooms open on the attack and settles, like a real
// section, plus a soft sub-octave for body. `bright` is the filter peak; `pan` places it.
const brass = (frequency, at, length, peak, { bright = 3400, pan = 0, vibrato = 0, attack = 0.025 } = {}) => [
  ...[-7, 0, 7].map(detune => ({
    frequency,
    detune,
    at,
    length,
    type: 'sawtooth',
    peak: peak * 0.8,
    attack,
    sweep: [bright * 0.16, bright, 0.07, bright * 0.55],
    q: 0.9,
    pan,
    vibrato
  })),
  ...(frequency > 140
    ? [
        {
          frequency: frequency / 2,
          at,
          length,
          type: 'square',
          peak: peak * 0.22,
          attack: attack * 1.5,
          sweep: [180, 800, 0.1, 520],
          pan
        }
      ]
    : [])
];
const pad = (notes, beat, beats, peak = 0.03) =>
  notes.flatMap((n, i) =>
    brass(NOTE[n], beat * BEAT, beats * BEAT + 0.15, peak, {
      bright: 1600,
      pan: (i - 1) * 0.25,
      attack: 0.06
    })
  );
// The fanfare: [note, beat, length in beats].
const MELODY = [
  ['A3', 0, 0.75],
  ['D4', 0.75, 0.25],
  ['E4', 1, 0.5],
  ['Fs4', 1.5, 0.5],
  ['A4', 2, 1.5],
  ['G4', 3.5, 0.5],
  ['Fs4', 4, 0.5],
  ['E4', 4.5, 0.5],
  ['D4', 5, 0.5],
  ['E4', 5.5, 0.5],
  ['Fs4', 6, 0.75],
  ['A4', 6.75, 0.25],
  ['D5', 7, 1]
];
// Harmony by beat: D (0-4), G (4-6), A (6-8), then the final D.
const HARMONY = [
  [0, 4, ['D3', 'A3', 'Fs3']],
  [4, 2, ['G2', 'D3', 'B3']],
  [6, 2, ['A2', 'E3', 'Cs4']]
];
// Staccato strings: sixteenths on each chord's root and fifth.
const STRINGS = HARMONY.flatMap(([from, beats, [root, fifth]]) =>
  Array.from({ length: beats * 4 }, (_, i) => {
    const frequency = NOTE[i % 4 === 2 ? fifth : root] * 2;
    // Violins on the left, violas on the right; a warm filter keeps the bow strokes from buzzing.
    return [
      [-8, -0.35],
      [8, 0.35]
    ].map(([detune, pan]) => ({
      frequency,
      detune,
      at: (from + i / 4) * BEAT,
      length: 0.1,
      type: 'sawtooth',
      peak: i % 4 === 0 ? 0.032 : 0.022,
      attack: 0.006,
      sweep: [2600, 1300, 0.07],
      q: 0.7,
      pan
    }));
  }).flat()
);
// Timpani: the drum's pitch settles after the stroke, with its overtone and a felt-mallet thump.
const timpani = (frequency, at, peak = 0.55, length = 0.9) => [
  { frequency, glide: 1.12, glideTime: 0.12, at, length, type: 'sine', peak, attack: 0.003, pan: -0.08 },
  {
    frequency: frequency * 1.5,
    glide: 1.08,
    glideTime: 0.1,
    at,
    length: length * 0.5,
    type: 'sine',
    peak: peak * 0.28,
    attack: 0.003,
    pan: -0.08
  },
  { type: 'noise', at, length: 0.09, peak: peak * 0.45, attack: 0.001, sweep: [700, 140, 0.06], pan: -0.08 }
];
const TIMPANI = [
  [0, 'D2'],
  [2, 'D2'],
  [4, 'G1'],
  [6, 'A1']
].flatMap(([beat, n]) => timpani(NOTE[n], beat * BEAT));
const ROLL = Array.from({ length: 8 }, (_, i) =>
  timpani(NOTE.D2, (7 + i / 8) * BEAT, 0.1 + i * 0.04, 0.16)
).flat();
// Snare on the backbeats and a fill before the finale: a tuned noise crack with a short body.
const snare = (at, peak = 0.13) => [
  {
    type: 'noise',
    at,
    length: 0.16,
    peak,
    attack: 0.001,
    sweep: [2400, 1500, 0.06],
    bandpass: true,
    q: 0.8,
    pan: 0.1
  },
  {
    frequency: 196,
    glide: 1.3,
    glideTime: 0.04,
    at,
    length: 0.08,
    type: 'triangle',
    peak: peak * 0.6,
    attack: 0.001,
    pan: 0.1
  }
];
const SNARE = [
  ...[1, 3, 5].flatMap(beat => snare(beat * BEAT)),
  ...[6.5, 6.75, 7, 7.25, 7.5, 7.625, 7.75, 7.875].flatMap((beat, i) => snare(beat * BEAT, 0.06 + i * 0.012))
];
// French horns: a warm countermelody under the trumpets, slightly left.
const HORNS = [
  ['Fs3', 0, 2],
  ['A3', 2, 2],
  ['B3', 4, 2],
  ['Cs4', 6, 1],
  ['D4', 7, 1]
].flatMap(([n, beat, beats]) =>
  brass(NOTE[n], beat * BEAT, beats * BEAT + 0.1, 0.034, {
    bright: 1300,
    pan: -0.3,
    vibrato: 8,
    attack: 0.07
  })
);
// The Signal motif: D5, A4, E5 (a falling fourth, then a rising fifth), short-short-long, like a
// pulse and its echo. It opens the sounder alone, played by a bright chime doubled by a muted
// trumpet over a quiet open fifth, and returns softly over the final chord as a signature.
export const MOTIF = Object.freeze([
  ['D5', 0, 0.5],
  ['A4', 0.5, 0.5],
  ['E5', 1, 1.6]
]);
const chime = (frequency, at, peak = 0.16, length = 1.4, pan = 0) => [
  { frequency, at, length, type: 'sine', peak, attack: 0.002, pan },
  {
    frequency: frequency * 2.756,
    at,
    length: length * 0.4,
    type: 'sine',
    peak: peak * 0.3,
    attack: 0.002,
    pan
  },
  {
    frequency: frequency * 5.404,
    at,
    length: length * 0.18,
    type: 'sine',
    peak: peak * 0.12,
    attack: 0.001,
    pan
  },
  { frequency, at, length: length * 0.6, type: 'triangle', peak: peak * 0.35, attack: 0.002, pan }
];
const INTRO = 2.6 * BEAT;
const SIGNATURE = [
  ...MOTIF.flatMap(([n, beat, beats]) => [
    ...chime(NOTE[n], beat * BEAT, 0.17, beats * BEAT + 1),
    ...brass(NOTE[n], beat * BEAT, beats * BEAT + 0.05, 0.03, {
      bright: 2200,
      attack: 0.015,
      vibrato: beats > 1 ? 10 : 0
    })
  ]),
  ...['D3', 'A3'].flatMap((n, i) =>
    [-6, 6].map(detune => ({
      frequency: NOTE[n],
      detune,
      at: 0,
      length: INTRO + 0.4,
      type: 'sawtooth',
      peak: 0.016,
      attack: 0.25,
      sweep: [400, 1200, 0.6],
      q: 0.7,
      pan: i ? 0.3 : -0.3
    }))
  )
];
const later = (notes, by) => notes.map(note => ({ ...note, at: note.at + by }));
const END = 8 * BEAT;
const THEME = [
  // The trumpets carry the fanfare, slightly right of center, with vibrato on held notes.
  ...MELODY.flatMap(([n, beat, beats]) => [
    ...brass(NOTE[n], beat * BEAT, beats * BEAT + 0.06, 0.075, {
      bright: 4200,
      pan: 0.15,
      vibrato: beats >= 1 ? 14 : 0,
      attack: 0.02
    }),
    {
      frequency: NOTE[n] * 2,
      at: beat * BEAT,
      length: beats * BEAT + 0.05,
      type: 'triangle',
      peak: 0.022,
      attack: 0.02,
      pan: 0.15
    }
  ]),
  ...HARMONY.flatMap(([beat, beats, notes]) => pad(notes, beat, beats)),
  ...HORNS,
  ...STRINGS,
  ...TIMPANI,
  ...ROLL,
  ...SNARE,
  // Reverse cymbal into the final chord, then the crash.
  {
    type: 'noise',
    at: 7 * BEAT,
    length: BEAT + 0.02,
    peak: 0.045,
    attack: BEAT,
    sweep: [3000, 9000, BEAT],
    highpass: true,
    hold: true,
    pan: 0.3
  },
  // The final chord, spread across the orchestra: low brass in the middle, horns and trumpets out wide.
  // It lands suspended (G above D), then the G falls to F-sharp for the full D-major resolution.
  ...['D2', 'A2', 'D3', 'A3', 'D4', 'A4'].flatMap((n, i) =>
    brass(NOTE[n], END, 2.4, 0.045, {
      bright: 3600,
      pan: i < 3 ? 0 : i % 2 ? -0.45 : 0.45,
      vibrato: 10,
      attack: 0.03
    })
  ),
  ...['G3', 'G4'].flatMap((n, i) =>
    brass(NOTE[n], END, 0.36, 0.045, { bright: 3600, pan: i ? 0.45 : -0.45, attack: 0.03 })
  ),
  ...['Fs3', 'Fs4'].flatMap((n, i) =>
    brass(NOTE[n], END + 0.3, 2.1, 0.047, { bright: 3800, pan: i ? 0.45 : -0.45, vibrato: 10, attack: 0.05 })
  ),
  ...timpani(NOTE.D2, END, 0.75, 1.9),
  {
    type: 'noise',
    at: END,
    length: 1.8,
    peak: 0.15,
    attack: 0.005,
    sweep: [9000, 5000, 1.3],
    highpass: true,
    pan: 0.3
  },
  { frequency: NOTE.D5 * 2, at: END, length: 1.7, type: 'triangle', peak: 0.035, attack: 0.01, pan: 0.2 },
  // The motif again, softly and a little slower, ringing over the resolved chord.
  ...MOTIF.flatMap(([n, beat]) => chime(NOTE[n], END + 0.75 + beat * BEAT * 1.2, 0.1, 1.6, 0.2))
];
export const STINGS = {
  // The Signal motif alone, then the theme.
  full: [...SIGNATURE, ...later(THEME, INTRO)]
};
const noiseBuffers = new WeakMap();
function noiseBuffer(ctx) {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffers.set(ctx, buffer);
  }
  return buffer;
}
/** A compressor and makeup gain: the sounder is loud and punchy without clipping. */
// A synthesized concert-hall impulse: stereo noise with an exponential decay and a short
// pre-delay, so the reverb blooms behind the attacks instead of smearing them.
const impulses = new WeakMap();
function hallImpulse(ctx, seconds = 2.4, predelay = 0.025) {
  let impulse = impulses.get(ctx);
  if (impulse) return impulse;
  const rate = ctx.sampleRate,
    length = Math.floor(rate * seconds);
  impulse = ctx.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let seed = channel ? 7 : 3;
    for (let i = Math.floor(rate * predelay); i < length; i++) {
      seed = (seed * 16807) % 2147483647;
      const t = i / length;
      data[i] = ((seed / 2147483647) * 2 - 1) * Math.pow(1 - t, 3.2) * (t < 0.04 ? t / 0.04 : 1);
    }
  }
  impulses.set(ctx, impulse);
  return impulse;
}
/** A compressor and makeup gain: the sounder is loud and punchy without clipping. */
export function sounderBus(ctx, destination = ctx.destination) {
  const comp = ctx.createDynamicsCompressor(),
    gain = ctx.createGain(),
    limiter = ctx.createDynamicsCompressor(),
    out = ctx.createGain(),
    input = ctx.createGain();
  comp.threshold.value = -20;
  comp.knee.value = 6;
  comp.ratio.value = 6;
  comp.attack.value = 0.003;
  comp.release.value = 0.25;
  gain.gain.value = 2.2;
  // A fast limiter catches the transients; the output sits just under full scale.
  limiter.threshold.value = -8;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  out.gain.value = 0.66;
  input.connect(comp);
  // Hall reverb on a send, so the theme sounds like an orchestra in a room rather than dry synthesis.
  if (ctx.createConvolver) {
    try {
      const hall = ctx.createConvolver(),
        wet = ctx.createGain(),
        tone = ctx.createBiquadFilter();
      hall.buffer = hallImpulse(ctx);
      tone.type = 'lowpass';
      tone.frequency.value = 5200;
      wet.gain.value = 0.32;
      input.connect(hall);
      hall.connect(tone);
      tone.connect(wet);
      wet.connect(comp);
    } catch {}
  }
  comp.connect(gain);
  gain.connect(limiter);
  limiter.connect(out);
  out.connect(destination);
  return input;
}
/**
 * Schedules notes on an audio context; used by the Board and by the offline render. Returns the
 * sources. A note may set `pan` (-1 left to 1 right), `vibrato` (cents), and a `sweep` filter of
 * [from, to, time] or [from, to, time, settle] where the filter blooms open and then settles.
 */
export function scheduleNotes(ctx, notes, destination, offset = 0.05) {
  const sources = [];
  for (const note of notes) {
    const start = ctx.currentTime + offset + note.at,
      attack = note.attack || 0.015,
      gain = ctx.createGain(),
      extras = [];
    let source;
    if (note.type === 'noise') {
      source = ctx.createBufferSource();
      source.buffer = noiseBuffer(ctx);
      source.loop = true;
    } else {
      source = ctx.createOscillator();
      source.type = note.type;
      source.frequency.setValueAtTime(note.frequency * (note.glide || 1), start);
      if (note.glide)
        source.frequency.exponentialRampToValueAtTime(note.frequency, start + (note.glideTime || 0.25));
      if (note.detune) source.detune.value = note.detune;
      if (note.vibrato && note.length > 0.4) {
        const lfo = ctx.createOscillator(),
          depth = ctx.createGain();
        lfo.frequency.value = 5.2;
        depth.gain.setValueAtTime(0, start);
        depth.gain.linearRampToValueAtTime(note.vibrato, start + Math.min(0.5, note.length * 0.5));
        lfo.connect(depth);
        depth.connect(source.detune);
        lfo.start(start);
        lfo.stop(start + note.length + 0.05);
        extras.push(lfo, depth);
      }
    }
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(note.peak, start + attack);
    // `hold` keeps a steady level and then releases quickly; otherwise the note decays.
    if (note.hold) {
      gain.gain.setValueAtTime(note.peak, start + note.length - 0.03);
      gain.gain.linearRampToValueAtTime(0, start + note.length);
    } else gain.gain.exponentialRampToValueAtTime(0.0008, start + note.length);
    let node = source;
    if (note.sweep) {
      const [from, to, time, settle] = note.sweep,
        filter = ctx.createBiquadFilter();
      filter.type = note.highpass ? 'highpass' : note.bandpass ? 'bandpass' : 'lowpass';
      filter.Q.value = note.q || 1.1;
      filter.frequency.setValueAtTime(from, start);
      filter.frequency.exponentialRampToValueAtTime(to, start + time);
      if (settle)
        filter.frequency.exponentialRampToValueAtTime(
          settle,
          start + Math.max(time + 0.05, Math.min(note.length, time + 0.45))
        );
      node.connect(filter);
      node = filter;
      extras.push(filter);
    }
    if (note.pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = note.pan;
      node.connect(panner);
      node = panner;
      extras.push(panner);
    }
    node.connect(gain);
    gain.connect(destination);
    source.start(start);
    source.stop(start + note.length + 0.05);
    source.onended = () => {
      source.disconnect();
      for (const x of extras) x.disconnect();
      gain.disconnect();
    };
    sources.push(source);
  }
  return sources;
}
export const stingLength = style => Math.max(...STINGS[style].map(n => n.at + n.length));
const DESK_INTRO = {
  local: 'Breaking local news.',
  national: 'Breaking news.',
  tech: 'Breaking from the Signal Desk.'
};
export function spokenBreaking(story) {
  return `${DESK_INTRO[story.desk] || DESK_INTRO.tech} ${story.title}. Reported by ${story.source}.`;
}
export function createBoardAlerts({ setDuckGain, button, host = globalThis, onNewscast = () => {} }) {
  let context,
    enabled = true,
    active = false,
    queue = [],
    busy = false,
    timer,
    voiceTimer,
    ducked = false,
    generation = 0,
    oscillators = [],
    playing = null;
  try {
    enabled = host.localStorage.getItem('signal:board-audio') !== 'off';
  } catch {}
  let preferred = enabled;
  function paint() {
    button.textContent = enabled ? 'Sound alerts on' : 'Sound alerts off';
    button.setAttribute('aria-pressed', String(enabled));
  }
  function duck() {
    if (!ducked) {
      ducked = true;
      setDuckGain(0.25);
    }
  }
  // Breaking news mutes the radio completely for the whole announcement.
  function mute() {
    ducked = true;
    setDuckGain(0);
  }
  function restore() {
    if (ducked) {
      ducked = false;
      setDuckGain(1);
    }
  }
  function cancel() {
    generation++;
    clearTimeout(timer);
    clearTimeout(voiceTimer);
    playing?.stop();
    queue = [];
    busy = false;
    for (const osc of oscillators) {
      try {
        osc.stop();
      } catch {}
    }
    oscillators = [];
    host.speechSynthesis?.cancel();
    restore();
  }
  function unlock() {
    if (!enabled) return;
    try {
      const Audio = host.AudioContext || host.webkitAudioContext;
      if (Audio) {
        context ||= new Audio();
        void context.resume().catch(() => {});
      }
    } catch {}
  }
  function next() {
    if (!active || !enabled || busy || !queue.length) return;
    busy = true;
    let finished = false;
    const item = queue.shift(),
      version = generation;
    if (item.kind === 'breaking') return breaking(item, version);
    if (item.kind === 'newscast') return newscast(item, version);
    const notes = tones[item.to] || tones.unknown;
    if (context?.state === 'running') duck();
    if (context?.state === 'running')
      notes.forEach((frequency, i) => {
        const osc = context.createOscillator(),
          gain = context.createGain(),
          start = context.currentTime + i * 0.18;
        osc.type = 'sine';
        osc.frequency.value = frequency;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.12, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
        osc.connect(gain);
        gain.connect(context.destination);
        osc.start(start);
        osc.stop(start + 0.18);
        oscillators.push(osc);
        osc.onended = () => {
          osc.disconnect();
          gain.disconnect();
          oscillators = oscillators.filter(x => x !== osc);
        };
      });
    const finish = () => {
      if (version !== generation || finished) return;
      finished = true;
      clearTimeout(voiceTimer);
      busy = false;
      restore();
      timer = setTimeout(next, 250);
    };
    timer = setTimeout(
      () => {
        if (version !== generation) return;
        restore(); // A queued or blocked utterance is not audible speech.
        if (host.speechSynthesis && host.SpeechSynthesisUtterance) {
          const utterance = new host.SpeechSynthesisUtterance(item.spoken || spokenChange(item));
          const voice = preferredAlertVoice(host.speechSynthesis.getVoices?.() || []);
          if (voice) utterance.voice = voice;
          utterance.lang = voice?.lang || 'en-US';
          utterance.rate = 1;
          utterance.pitch = 1;
          utterance.onstart = () => {
            if (version === generation && !finished) duck();
          };
          utterance.onend = finish;
          utterance.onerror = finish;
          voiceTimer = setTimeout(() => {
            host.speechSynthesis.cancel();
            finish();
          }, 15000);
          try {
            host.speechSynthesis.speak(utterance);
          } catch {
            finish();
          }
        } else finish();
      },
      notes.length * 180 + 100
    );
  }
  function play(notes) {
    if (context?.state !== 'running') return;
    const sources = scheduleNotes(context, notes, sounderBus(context));
    oscillators.push(...sources);
    for (const source of sources) {
      const done = source.onended;
      source.onended = () => {
        done();
        oscillators = oscillators.filter(x => x !== source);
      };
    }
  }
  // A newscast opens with the sounder, then plays with the radio muted until it ends.
  function newscast(item, version) {
    let finished = false,
      limit;
    const audio = new host.Audio();
    audio.preload = 'auto';
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(limit);
      playing = null;
      try {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      } catch {}
      onNewscast(null);
      if (version !== generation) return;
      busy = false;
      restore();
      timer = setTimeout(next, 250);
    };
    playing = { stop: finish };
    mute();
    play(STINGS.full);
    onNewscast(item.cast);
    timer = setTimeout(
      () => {
        if (version !== generation || finished) return;
        audio.src = item.cast.audio;
        audio.onended = finish;
        audio.onerror = finish;
        limit = setTimeout(finish, ((item.cast.seconds || 360) + 45) * 1000);
        audio.play().catch(finish);
      },
      stingLength('full') * 1000 + 300
    );
  }
  // Breaking news: the radio is muted from the sting until the headline has been spoken.
  function breaking(item, version) {
    let finished = false;
    const finish = () => {
      if (version !== generation || finished) return;
      finished = true;
      clearTimeout(voiceTimer);
      busy = false;
      restore();
      timer = setTimeout(next, 250);
    };
    mute();
    play(STINGS[item.style]);
    timer = setTimeout(
      () => {
        if (version !== generation) return;
        if (item.style !== 'full' || !host.speechSynthesis || !host.SpeechSynthesisUtterance) {
          finish();
          return;
        }
        const utterance = new host.SpeechSynthesisUtterance(spokenBreaking(item.story));
        const voice = preferredAlertVoice(host.speechSynthesis.getVoices?.() || []);
        if (voice) utterance.voice = voice;
        utterance.lang = voice?.lang || 'en-US';
        utterance.rate = 1;
        // Blocked or queued speech is silent; give up on the voice (and unmute) if it hasn't started in 3 s.
        let started = false;
        utterance.onstart = () => {
          started = true;
        };
        utterance.onend = finish;
        utterance.onerror = finish;
        voiceTimer = setTimeout(() => {
          if (!started) {
            host.speechSynthesis.cancel();
            finish();
            return;
          }
          voiceTimer = setTimeout(() => {
            host.speechSynthesis.cancel();
            finish();
          }, 20000);
        }, 3000);
        try {
          host.speechSynthesis.speak(utterance);
        } catch {
          finish();
        }
      },
      stingLength(item.style) * 1000 + 150
    );
  }
  button.onclick = () => {
    enabled = !enabled;
    preferred = enabled;
    try {
      host.localStorage.setItem('signal:board-audio', enabled ? 'on' : 'off');
    } catch {}
    if (enabled) unlock();
    else cancel();
    paint();
  };
  paint();
  return {
    unlock,
    newscast(cast) {
      if (!active || !enabled || !cast?.audio || playing || queue.some(x => x.kind === 'newscast'))
        return false;
      queue.push({ kind: 'newscast', cast });
      next();
      return true;
    },
    stopNewscast() {
      playing?.stop();
    },
    start({ silent = false } = {}) {
      active = true;
      enabled = preferred && !silent;
      paint();
      host.speechSynthesis?.getVoices?.();
      unlock();
    },
    stop() {
      active = false;
      cancel();
      void context?.suspend().catch(() => {});
    },
    breaking(story, style) {
      if (!active || !enabled || !STINGS[style] || !story?.title) return;
      queue = queue.filter(x => x.kind !== 'breaking');
      queue.unshift({ kind: 'breaking', story, style });
      next();
    },
    announce(changes) {
      if (!active || !enabled) return;
      for (const change of changes) {
        const i = queue.findIndex(x => x.name === change.name);
        if (i >= 0) queue[i] = change;
        else queue.push(change);
      }
      queue = queue.slice(-32);
      next();
    }
  };
}
