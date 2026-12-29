import {useEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {Mic,MicOff,PhoneOff,MessageSquareText,Volume2} from 'lucide-react'
import './live-voice.css'

type Line={role:'You'|'Arvia';text:string}
export function LiveVoice({onClose,lang}:{onClose:()=>void;lang:string}){
  const [status,S]=useState('Connecting'),[error,E]=useState(''),[muted,M]=useState(false)
  const [transcript,T]=useState(false),[lines,L]=useState<Line[]>([])
  const mute=useRef(false), close=useRef(onClose), end=useRef<HTMLDivElement>(null)
  useEffect(()=>{close.current=onClose},[onClose])
  useEffect(()=>{end.current?.scrollIntoView({behavior:'smooth',block:'nearest'})},[lines,transcript])
  useEffect(()=>{
    let active=true, stream:MediaStream|undefined, ctx:AudioContext|undefined
    let socket:WebSocket|undefined, processor:ScriptProcessorNode|undefined, source:MediaStreamAudioSourceNode|undefined
    let next=0, ready=false
    const playing=new Set<AudioBufferSourceNode>()
    function silence(){playing.forEach(n=>{try{n.stop()}catch{}});playing.clear();next=ctx?.currentTime||0}
    function caption(role:Line['role'],text:string){
      L(prev=>{const last=prev[prev.length-1];return last?.role===role?[...prev.slice(0,-1),{role,text:last.text+text}]:[...prev,{role,text}]})
    }
    function fail(message:string){if(active){E(message);S('Disconnected')}}
    async function start(){
      try{
        stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
        if(!active){stream.getTracks().forEach(t=>t.stop());return}
        ctx=new AudioContext()
        await ctx.resume()
        const protocol=location.protocol==='https:'?'wss:':'ws:'
        socket=new WebSocket(protocol+'//'+location.host+'/api/v1/voice/live')
        socket.onmessage=event=>{
          if(!active||!ctx)return
          const msg=JSON.parse(event.data)
          if(msg.error){fail(msg.error);return}
          if(msg.setupComplete){
            ready=true;S('Listening')
            socket?.send(JSON.stringify({clientContent:'start'}))
            source=ctx.createMediaStreamSource(stream!)
            processor=ctx.createScriptProcessor(2048,1,1)
            source.connect(processor);processor.connect(ctx.destination)
            processor.onaudioprocess=e=>{
              if(!ready||mute.current||socket?.readyState!==WebSocket.OPEN)return
              const input=e.inputBuffer.getChannelData(0), ratio=ctx!.sampleRate/16000
              const pcm=new Int16Array(Math.floor(input.length/ratio))
              for(let i=0;i<pcm.length;i++)pcm[i]=Math.max(-1,Math.min(1,input[Math.floor(i*ratio)]))*32767
              const bytes=new Uint8Array(pcm.buffer)
              let binary='';for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i])
              if(socket.bufferedAmount<100000)socket.send(JSON.stringify({realtimeInput:{audio:{mimeType:'audio/pcm;rate=16000',data:btoa(binary)}}}))
            }
          }
          const content=msg.serverContent
          if(content?.interrupted){silence();S(mute.current?'Muted':'Listening')}
          if(content?.inputTranscription?.text)caption('You',content.inputTranscription.text)
          if(content?.outputTranscription?.text)caption('Arvia',content.outputTranscription.text)
          for(const part of content?.modelTurn?.parts||[]){
            if(!part.inlineData?.data)continue
            const raw=atob(part.inlineData.data), bytes=Uint8Array.from(raw,c=>c.charCodeAt(0))
            const samples=new Int16Array(bytes.buffer,0,Math.floor(bytes.length/2))
            const buffer=ctx.createBuffer(1,samples.length,24000), channel=buffer.getChannelData(0)
            for(let i=0;i<samples.length;i++)channel[i]=samples[i]/32768
            const node=ctx.createBufferSource();node.buffer=buffer;node.connect(ctx.destination)
            const at=Math.max(ctx.currentTime+.025,next);next=at+buffer.duration
            playing.add(node);node.onended=()=>{playing.delete(node);if(!playing.size&&active)S(mute.current?'Muted':'Listening')}
            node.start(at);S('Speaking')
          }
        }
        socket.onerror=()=>fail('Unable to connect to live voice.')
        socket.onclose=()=>{ready=false;if(active)fail('Voice session ended. Close and reopen to reconnect.')}
      }catch{fail('Microphone access is required. Check your browser permissions.')}
    }
    void start()
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close.current()}
    window.addEventListener('keydown',key)
    return()=>{active=false;ready=false;window.removeEventListener('keydown',key);socket?.close();silence()
      if(processor){processor.onaudioprocess=null;processor.disconnect()}source?.disconnect()
      stream?.getTracks().forEach(t=>t.stop());void ctx?.close()}
  },[])
  return createPortal(<div className="live-voice" role="dialog" aria-modal="true" aria-label="Arvia live voice">
    <header><span><img src="/mark.svg" alt=""/>Arvia AI</span><small>Live voice · {lang}</small></header>
    <section className="live-stage">
      <div className={'live-orb '+(status==='Speaking'?'speaking':'')}><img src="/mark.svg" alt=""/></div>
      <h2 aria-live="polite">{status}</h2>
      <p>{error||'Speak naturally. You can interrupt Arvia at any time.'}</p>
      <div className="live-caption">{lines.slice(-2).map((l,i)=><p key={i}><b>{l.role}</b> {l.text}</p>)}</div>
    </section>
    {transcript&&<aside className="live-transcript"><h3>Transcript</h3>{lines.length?lines.map((l,i)=><p key={i}><b>{l.role}</b> {l.text}</p>):<p>No speech yet.</p>}<div ref={end}/></aside>}
    <footer><div className="live-dock">
      <button aria-label={muted?'Unmute microphone':'Mute microphone'} onClick={()=>{mute.current=!mute.current;M(mute.current);S(mute.current?'Muted':'Listening')}}>{muted?<MicOff/>:<Mic/>}</button>
      <button aria-label="Toggle transcript" aria-pressed={transcript} onClick={()=>T(v=>!v)}><MessageSquareText/></button>
      <button aria-label="End voice call" className="end-call" onClick={onClose}><PhoneOff/></button>
    </div><small><Volume2 size={14}/> Synthetic demo · Clinician review required</small></footer>
  </div>,document.body)
}
