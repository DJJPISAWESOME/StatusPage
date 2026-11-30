const labels={operational:'operational',degraded:'degraded',outage:'an outage',maintenance:'maintenance',unknown:'unconfirmed'};
export const tones={operational:[523,659,784],degraded:[440,349],outage:[330,220,330],maintenance:[392,494],unknown:[294,262]};
export function spokenChange(change){return `${change.name}. Status changed from ${labels[change.from]||'unconfirmed'} to ${labels[change.to]||'unconfirmed'}.`;}
// Voice names vary by browser and OS; only rank voices actually exposed by the device.
export function preferredAlertVoice(voices=[]){
  const score=voice=>{
    const lang=voice.lang.toLowerCase().replaceAll('_','-'),name=voice.name;
    const quality=/natural|neural|premium|enhanced/i.test(name)?300:/google/i.test(name)?200:0;
    return quality+(lang==='en-us'?50:0)+(voice.default?10:0);
  };
  return voices.filter(voice=>/^en(?:[-_]|$)/i.test(voice.lang)).sort((a,b)=>score(b)-score(a))[0]||null;
}
// Breaking news theme: an original network-news fanfare in D major at 132 beats a minute.
// A trumpet-like melody rising in fourths over driving staccato strings, a D, G, A, D
// progression in the low brass, timpani on the strong beats, a roll and reverse cymbal into a
// full D-major final chord. Brass and strings are doubled, detuned saw waves through filters.
const BEAT=60/132;
const NOTE={G1:49,A1:55,D2:73.4,G2:98,A2:110,B2:123.5,D3:146.8,E3:164.8,G3:196,A3:220,B3:246.9,Cs4:277.2,D4:293.7,E4:329.6,Fs4:370,G4:392,A4:440,D5:587.3,Fs3:185};
const brass=(frequency,at,length,peak,sweep=[500,3400,.06])=>[-6,6].map(detune=>({frequency,detune,at,length,type:'sawtooth',peak,attack:.025,sweep}));
const pad=(notes,beat,beats,peak=.032)=>notes.flatMap(n=>brass(NOTE[n],beat*BEAT,beats*BEAT+.15,peak,[250,1500,.3]));
// The fanfare: [note, beat, length in beats].
const MELODY=[['A3',0,.75],['D4',.75,.25],['E4',1,.5],['Fs4',1.5,.5],['A4',2,1.5],['G4',3.5,.5],['Fs4',4,.5],['E4',4.5,.5],['D4',5,.5],['E4',5.5,.5],['Fs4',6,.75],['A4',6.75,.25],['D5',7,1]];
// Harmony by beat: D (0-4), G (4-6), A (6-8), then the final D.
const HARMONY=[[0,4,['D3','A3','Fs3']],[4,2,['G2','D3','B3']],[6,2,['A2','E3','Cs4']]];
// Staccato strings: sixteenths on each chord's root and fifth.
const STRINGS=HARMONY.flatMap(([from,beats,[root,fifth]])=>Array.from({length:beats*4},(_,i)=>{
  const frequency=NOTE[i%4===2?fifth:root]*2;
  return [-5,5].map(detune=>({frequency,detune,at:(from+i/4)*BEAT,length:.09,type:'sawtooth',peak:i%4===0?.03:.02,attack:.005,sweep:[1800,1100,.08]}));
}).flat());
const TIMPANI=[[0,'D2'],[2,'D2'],[4,'G1'],[6,'A1']].map(([beat,n])=>({frequency:NOTE[n],glide:1.5,at:beat*BEAT,length:.8,type:'sine',peak:.55,attack:.004}));
const ROLL=Array.from({length:8},(_,i)=>({frequency:NOTE.D2,at:(7+i/8)*BEAT,length:.12,type:'sine',peak:.12+i*.045,attack:.003}));
const END=8*BEAT;
export const STINGS={
  full:[
    ...MELODY.flatMap(([n,beat,beats])=>[...brass(NOTE[n],beat*BEAT,beats*BEAT+.06,.07),{frequency:NOTE[n]*2,at:beat*BEAT,length:beats*BEAT+.05,type:'triangle',peak:.028,attack:.02}]),
    ...HARMONY.flatMap(([beat,beats,notes])=>pad(notes,beat,beats)),
    ...STRINGS,...TIMPANI,...ROLL,
    // Reverse cymbal into the final chord, then the crash.
    {type:'noise',at:7*BEAT,length:BEAT+.02,peak:.04,attack:BEAT,sweep:[3000,9000,BEAT],highpass:true,hold:true},
    ...['D2','A2','D3','Fs3','A3','D4','Fs4','A4'].flatMap(n=>brass(NOTE[n],END,2.1,.045,[400,3200,.2])),
    {frequency:NOTE.D2,glide:1.6,at:END,length:1.8,type:'sine',peak:.7,attack:.004},
    {type:'noise',at:END,length:1.7,peak:.14,attack:.005,sweep:[9000,5000,1.3],highpass:true},
    {frequency:NOTE.D5*2,at:END,length:1.6,type:'triangle',peak:.04,attack:.01}
  ]
};
const noiseBuffers=new WeakMap();
function noiseBuffer(ctx){let buffer=noiseBuffers.get(ctx);if(!buffer){buffer=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate);const data=buffer.getChannelData(0);for(let i=0;i<data.length;i++)data[i]=Math.random()*2-1;noiseBuffers.set(ctx,buffer);}return buffer;}
/** A compressor and makeup gain: the sounder is loud and punchy without clipping. */
export function sounderBus(ctx,destination=ctx.destination){
  const comp=ctx.createDynamicsCompressor(),gain=ctx.createGain(),limiter=ctx.createDynamicsCompressor(),out=ctx.createGain();
  comp.threshold.value=-20;comp.knee.value=6;comp.ratio.value=6;comp.attack.value=.003;comp.release.value=.25;gain.gain.value=2.2;
  // A fast limiter catches the impacts' transients; the output sits just under full scale.
  limiter.threshold.value=-8;limiter.knee.value=0;limiter.ratio.value=20;limiter.attack.value=.001;limiter.release.value=.08;out.gain.value=.9;
  comp.connect(gain);gain.connect(limiter);limiter.connect(out);out.connect(destination);return comp;
}
/** Schedules notes on an audio context; used by the Board and by the offline render. Returns the sources. */
export function scheduleNotes(ctx,notes,destination,offset=.05){
  const sources=[];
  for(const note of notes){
    const start=ctx.currentTime+offset+note.at,attack=note.attack||.015,gain=ctx.createGain();
    let source;
    if(note.type==='noise'){source=ctx.createBufferSource();source.buffer=noiseBuffer(ctx);source.loop=true;}
    else{source=ctx.createOscillator();source.type=note.type;source.frequency.setValueAtTime(note.frequency*(note.glide||1),start);if(note.glide)source.frequency.exponentialRampToValueAtTime(note.frequency,start+.25);if(note.detune)source.detune.value=note.detune;}
    gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(note.peak,start+attack);
    // `hold` keeps a steady level (a time tone) and then releases quickly; otherwise the note decays.
    if(note.hold){gain.gain.setValueAtTime(note.peak,start+note.length-.03);gain.gain.linearRampToValueAtTime(0,start+note.length);}else gain.gain.exponentialRampToValueAtTime(.0008,start+note.length);
    let filter=null;
    if(note.sweep){const [from,to,time]=note.sweep;filter=ctx.createBiquadFilter();filter.type=note.highpass?'highpass':'lowpass';filter.Q.value=1.1;filter.frequency.setValueAtTime(from,start);filter.frequency.exponentialRampToValueAtTime(to,start+time);source.connect(filter);filter.connect(gain);}
    else source.connect(gain);
    gain.connect(destination);source.start(start);source.stop(start+note.length+.05);
    source.onended=()=>{source.disconnect();filter?.disconnect();gain.disconnect();};
    sources.push(source);
  }
  return sources;
}
export const stingLength=style=>Math.max(...STINGS[style].map(n=>n.at+n.length));
const DESK_INTRO={local:'Breaking local news.',national:'Breaking news.',tech:'Breaking from the Signal Desk.'};
export function spokenBreaking(story){return `${DESK_INTRO[story.desk]||DESK_INTRO.tech} ${story.title}. Reported by ${story.source}.`;}
export function createBoardAlerts({setDuckGain,button,host=globalThis,onNewscast=()=>{}}) {
  let context,enabled=true,active=false,queue=[],busy=false,timer,voiceTimer,ducked=false,generation=0,oscillators=[],playing=null;
  try{enabled=host.localStorage.getItem('signal:board-audio')!=='off';}catch{}
  function paint(){button.textContent=enabled?'Sound alerts on':'Sound alerts off';button.setAttribute('aria-pressed',String(enabled));}
  function duck(){if(!ducked){ducked=true;setDuckGain(.25);}}
  // Breaking news mutes the radio completely for the whole announcement.
  function mute(){ducked=true;setDuckGain(0);}
  function restore(){if(ducked){ducked=false;setDuckGain(1);}}
  function cancel(){generation++;clearTimeout(timer);clearTimeout(voiceTimer);playing?.stop();queue=[];busy=false;for(const osc of oscillators){try{osc.stop();}catch{}}oscillators=[];host.speechSynthesis?.cancel();restore();}
  function unlock(){if(!enabled)return;try{const Audio=host.AudioContext||host.webkitAudioContext;if(Audio){context ||= new Audio();void context.resume().catch(()=>{});}}catch{}}
  function next(){
    if(!active||!enabled||busy||!queue.length)return;
    busy=true;let finished=false;const item=queue.shift(),version=generation;
    if(item.kind==='breaking')return breaking(item,version);
    if(item.kind==='newscast')return newscast(item,version);
    const notes=tones[item.to]||tones.unknown;
    if(context?.state==='running')duck();
    if(context?.state==='running')notes.forEach((frequency,i)=>{const osc=context.createOscillator(),gain=context.createGain(),start=context.currentTime+i*.18;osc.type='sine';osc.frequency.value=frequency;gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(.12,start+.02);gain.gain.exponentialRampToValueAtTime(.001,start+.16);osc.connect(gain);gain.connect(context.destination);osc.start(start);osc.stop(start+.18);oscillators.push(osc);osc.onended=()=>{osc.disconnect();gain.disconnect();oscillators=oscillators.filter(x=>x!==osc);};});
    const finish=()=>{if(version!==generation||finished)return;finished=true;clearTimeout(voiceTimer);busy=false;restore();timer=setTimeout(next,250);};
    timer=setTimeout(()=>{
      if(version!==generation)return;
      restore(); // A queued or blocked utterance is not audible speech.
      if(host.speechSynthesis&&host.SpeechSynthesisUtterance){const utterance=new host.SpeechSynthesisUtterance(item.spoken||spokenChange(item));const voice=preferredAlertVoice(host.speechSynthesis.getVoices?.()||[]);if(voice)utterance.voice=voice;utterance.lang=voice?.lang||'en-US';utterance.rate=1;utterance.pitch=1;utterance.onstart=()=>{if(version===generation&&!finished)duck();};utterance.onend=finish;utterance.onerror=finish;voiceTimer=setTimeout(()=>{host.speechSynthesis.cancel();finish();},15000);try{host.speechSynthesis.speak(utterance);}catch{finish();}}
      else finish();
    },notes.length*180+100);
  }
  function play(notes){
    if(context?.state!=='running')return;
    const sources=scheduleNotes(context,notes,sounderBus(context));oscillators.push(...sources);
    for(const source of sources){const done=source.onended;source.onended=()=>{done();oscillators=oscillators.filter(x=>x!==source);};}
  }
  // A newscast opens with the sounder, then plays with the radio muted until it ends.
  function newscast(item,version){
    let finished=false,limit;const audio=new host.Audio();audio.preload='auto';
    const finish=()=>{if(finished)return;finished=true;clearTimeout(limit);playing=null;try{audio.pause();audio.removeAttribute('src');audio.load();}catch{}onNewscast(null);if(version!==generation)return;busy=false;restore();timer=setTimeout(next,250);};
    playing={stop:finish};mute();play(STINGS.full);onNewscast(item.cast);
    timer=setTimeout(()=>{
      if(version!==generation||finished)return;
      audio.src=item.cast.audio;audio.onended=finish;audio.onerror=finish;
      limit=setTimeout(finish,((item.cast.seconds||360)+45)*1000);
      audio.play().catch(finish);
    },stingLength('full')*1000+300);
  }
  // Breaking news: the radio is muted from the sting until the headline has been spoken.
  function breaking(item,version){
    let finished=false;
    const finish=()=>{if(version!==generation||finished)return;finished=true;clearTimeout(voiceTimer);busy=false;restore();timer=setTimeout(next,250);};
    mute();play(STINGS[item.style]);
    timer=setTimeout(()=>{
      if(version!==generation)return;
      if(item.style!=='full'||!host.speechSynthesis||!host.SpeechSynthesisUtterance){finish();return;}
      const utterance=new host.SpeechSynthesisUtterance(spokenBreaking(item.story));const voice=preferredAlertVoice(host.speechSynthesis.getVoices?.()||[]);if(voice)utterance.voice=voice;utterance.lang=voice?.lang||'en-US';utterance.rate=1;
      // Blocked or queued speech is silent; give up on the voice (and unmute) if it hasn't started in 3 s.
      let started=false;utterance.onstart=()=>{started=true;};utterance.onend=finish;utterance.onerror=finish;
      voiceTimer=setTimeout(()=>{if(!started){host.speechSynthesis.cancel();finish();return;}voiceTimer=setTimeout(()=>{host.speechSynthesis.cancel();finish();},20000);},3000);
      try{host.speechSynthesis.speak(utterance);}catch{finish();}
    },stingLength(item.style)*1000+150);
  }
  button.onclick=()=>{enabled=!enabled;try{host.localStorage.setItem('signal:board-audio',enabled?'on':'off');}catch{}if(enabled)unlock();else cancel();paint();};paint();
  return {newscast(cast){if(!active||!enabled||!cast?.audio||playing||queue.some(x=>x.kind==='newscast'))return false;queue.push({kind:'newscast',cast});next();return true;},stopNewscast(){playing?.stop();},start(){active=true;host.speechSynthesis?.getVoices?.();unlock();},stop(){active=false;cancel();void context?.suspend().catch(()=>{});},breaking(story,style){if(!active||!enabled||!STINGS[style]||!story?.title)return;queue=queue.filter(x=>x.kind!=='breaking');queue.unshift({kind:'breaking',story,style});next();},announce(changes){if(!active||!enabled)return;for(const change of changes){const i=queue.findIndex(x=>x.name===change.name);if(i>=0)queue[i]=change;else queue.push(change);}queue=queue.slice(-32);next();}};
}
