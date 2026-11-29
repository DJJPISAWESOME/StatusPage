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
// Original breaking-news stings, synthesized in the browser. 'full' is a rising call with a
// held chord; 'chime' is three soft falling bells for class time.
export const STINGS={
  full:[...[659.3,987.8,1318.5,659.3,987.8,1318.5].map((frequency,i)=>({frequency,at:i*.11,length:.16,type:'triangle',peak:.13})),{frequency:55,at:.66,length:1.2,type:'sine',peak:.35},...[440,659.3,880].map(frequency=>({frequency,at:.7,length:1.9,type:'sawtooth',peak:.035}))],
  chime:[1046.5,784,659.3].map((frequency,i)=>({frequency,at:i*.32,length:1.4,type:'sine',peak:.16}))
};
export const stingLength=style=>Math.max(...STINGS[style].map(n=>n.at+n.length));
export function spokenBreaking(story){return `Breaking from the Signal Desk. ${story.title}. Reported by ${story.source}.`;}
export function createBoardAlerts({setDuckGain,button,host=globalThis}) {
  let context,enabled=true,active=false,queue=[],busy=false,timer,voiceTimer,ducked=false,generation=0,oscillators=[];
  try{enabled=host.localStorage.getItem('signal:board-audio')!=='off';}catch{}
  function paint(){button.textContent=enabled?'Sound alerts on':'Sound alerts off';button.setAttribute('aria-pressed',String(enabled));}
  function duck(){if(!ducked){ducked=true;setDuckGain(.25);}}
  // Breaking news mutes the radio completely for the whole announcement.
  function mute(){ducked=true;setDuckGain(0);}
  function restore(){if(ducked){ducked=false;setDuckGain(1);}}
  function cancel(){generation++;clearTimeout(timer);clearTimeout(voiceTimer);queue=[];busy=false;for(const osc of oscillators){try{osc.stop();}catch{}}oscillators=[];host.speechSynthesis?.cancel();restore();}
  function unlock(){if(!enabled)return;try{const Audio=host.AudioContext||host.webkitAudioContext;if(Audio){context ||= new Audio();void context.resume().catch(()=>{});}}catch{}}
  function next(){
    if(!active||!enabled||busy||!queue.length)return;
    busy=true;let finished=false;const item=queue.shift(),version=generation;
    if(item.kind==='breaking')return breaking(item,version);
    const notes=tones[item.to]||tones.unknown;
    if(context?.state==='running')duck();
    if(context?.state==='running')notes.forEach((frequency,i)=>{const osc=context.createOscillator(),gain=context.createGain(),start=context.currentTime+i*.18;osc.type='sine';osc.frequency.value=frequency;gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(.12,start+.02);gain.gain.exponentialRampToValueAtTime(.001,start+.16);osc.connect(gain);gain.connect(context.destination);osc.start(start);osc.stop(start+.18);oscillators.push(osc);osc.onended=()=>{osc.disconnect();gain.disconnect();oscillators=oscillators.filter(x=>x!==osc);};});
    const finish=()=>{if(version!==generation||finished)return;finished=true;clearTimeout(voiceTimer);busy=false;restore();timer=setTimeout(next,250);};
    timer=setTimeout(()=>{
      if(version!==generation)return;
      restore(); // A queued or blocked utterance is not audible speech.
      if(host.speechSynthesis&&host.SpeechSynthesisUtterance){const utterance=new host.SpeechSynthesisUtterance(spokenChange(item));const voice=preferredAlertVoice(host.speechSynthesis.getVoices?.()||[]);if(voice)utterance.voice=voice;utterance.lang=voice?.lang||'en-US';utterance.rate=1;utterance.pitch=1;utterance.onstart=()=>{if(version===generation&&!finished)duck();};utterance.onend=finish;utterance.onerror=finish;voiceTimer=setTimeout(()=>{host.speechSynthesis.cancel();finish();},15000);try{host.speechSynthesis.speak(utterance);}catch{finish();}}
      else finish();
    },notes.length*180+100);
  }
  function play(notes){
    if(context?.state!=='running')return;
    for(const note of notes){const osc=context.createOscillator(),gain=context.createGain(),start=context.currentTime+.05+note.at;osc.type=note.type;osc.frequency.value=note.frequency;gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(note.peak,start+.015);gain.gain.exponentialRampToValueAtTime(.0008,start+note.length);osc.connect(gain);gain.connect(context.destination);osc.start(start);osc.stop(start+note.length+.05);oscillators.push(osc);osc.onended=()=>{osc.disconnect();gain.disconnect();oscillators=oscillators.filter(x=>x!==osc);};}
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
  return {start(){active=true;host.speechSynthesis?.getVoices?.();unlock();},stop(){active=false;cancel();void context?.suspend().catch(()=>{});},breaking(story,style){if(!active||!enabled||!STINGS[style]||!story?.title)return;queue=queue.filter(x=>x.kind!=='breaking');queue.unshift({kind:'breaking',story,style});next();},announce(changes){if(!active||!enabled)return;for(const change of changes){const i=queue.findIndex(x=>x.name===change.name);if(i>=0)queue[i]=change;else queue.push(change);}queue=queue.slice(-32);next();}};
}
