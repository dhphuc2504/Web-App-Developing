import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Editor,blocksFrom} from './Editor.jsx';
import {keep,makeKey,read,useRoom} from './room.js';
import './style.css';

function Mark(){return <span aria-hidden="true" className="mark"><i/><b/></span>;}
function Theme() {
  const [mode,setMode]=useState(()=>localStorage.getItem('relay.theme') || (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
  useEffect(()=>{document.documentElement.dataset.theme=mode;localStorage.setItem('relay.theme',mode);},[mode]);
  return <div className="theme" role="group" aria-label="Appearance">{['light','dark'].map(t=><button key={t} aria-pressed={mode===t} onClick={()=>setMode(t)}><span aria-hidden="true">{t==='light'?'☼':'☾'}</span> {t==='light'?'Light':'Dark'}</button>)}</div>;
}

function Join({rooms,join}) {
  const [name,setName]=useState(''),[room,setRoom]=useState(rooms[0].id);
  return <main className="join-wrap"><div className="join-panel">
    <div className="poster" aria-hidden="true">
      <div className="orbit outer"/><div className="orbit inner"/>
      <div className="bubble back"><i/><i/><i/></div>
      <div className="bubble front"><b/><b/></div>
    </div>
    <form className="join-form" onSubmit={e=>{e.preventDefault();if(name.trim())join(name.trim(),room);}}>
      <h1>Join a room<span>.</span></h1>
      <p>Choose a name and a place to talk.</p>
      <label htmlFor="nickname">Display name</label>
      <input id="nickname" autoComplete="off" placeholder="Your name" required maxLength={32} value={name} onChange={e=>setName(e.target.value)}/>
      <fieldset><legend>Room</legend><div className="choices">{rooms.map(r=><label className="choice" key={r.id}>
        <input type="radio" name="room" checked={room===r.id} onChange={()=>setRoom(r.id)}/><span>#</span>{r.name}
      </label>)}</div></fieldset>
      <button className="primary" disabled={!name.trim()}>Join room <span aria-hidden="true">→</span></button>
    </form></div></main>;
}

function Runs({runs}) {
  return runs.map((r,i)=>{
    let node=r.text;
    if(r.bold)node=<strong>{node}</strong>;
    if(r.italic)node=<em>{node}</em>;
    return r.href?<a key={i} href={r.href} target="_blank" rel="noopener noreferrer">{node}</a>:<React.Fragment key={i}>{node}</React.Fragment>;
  });
}
function Message({m,ticket}) {
  return <article className={'message'+(m.mine?' mine':'')}>
    <span className="avatar" aria-hidden="true">{m.name.slice(0,1).toUpperCase()}</span>
    <div className="entry"><div className="byline"><strong>{m.name}</strong>{m.mine&&<small>you</small>}
      <time dateTime={new Date(m.sent).toISOString()} title={new Date(m.sent).toLocaleString()}>{new Date(m.sent).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time></div>
      <div className="body">{m.blocks.map((b,i)=>{
        if(b.type==='paragraph')return <p key={i}><Runs runs={b.runs}/></p>;
        const List=b.type==='bullet'?'ul':'ol';
        return <List key={i}>{b.items.map((runs,j)=><li key={j}><Runs runs={runs}/></li>)}</List>;
      })}
      {m.image && ticket && <img loading="lazy" className="attachment" src={'/api/images/'+m.image+'?ticket='+ticket} alt={'Image from '+m.name}/>}</div>
    </div></article>;
}
function Chat({person,room,rooms,changeRoom,leave}) {
  const slot='relay.draft.'+person.owner+'.'+room;
  const draft=useRef(read(slot)),input=useRef(null),timeline=useRef(null),follow=useRef(true),inFlight=useRef(false);
  const [revision,setRevision]=useState(0),[file,setFile]=useState(null),[error,setError]=useState(''),[uploading,setUploading]=useState(false);
  const [receipt,setReceipt]=useState('');
  const chat=useRoom(person,room,()=>{
    keep(slot,null);draft.current=null;setRevision(v=>v+1);setFile(null);
    setReceipt('Sent');setError('');follow.current=true;
  });
  const selected=rooms.find(r=>r.id===room);
  const busy=Boolean(chat.pending)||uploading;
  useEffect(()=>{
    if(timeline.current && follow.current)timeline.current.scrollTop=timeline.current.scrollHeight;
  },[chat.messages]);
  async function send() {
    if(busy||inFlight.current||chat.state!=='Connected')return;
    const blocks=blocksFrom(draft.current);
    if(!file && !blocks.some(b=>(b.items||[b.runs]).some(runs=>runs.some(r=>r.text.trim())))){
      setError('Write a message or attach an image.');return;
    }
    setError('');setReceipt('');inFlight.current=true;
    try {
      let image=null;
      if(file){
        setUploading(true);
        const res=await fetch('/api/uploads',{method:'POST',headers:{'X-Room-Ticket':chat.ticket,'Content-Type':'application/octet-stream'},body:file});
        const body=await res.json();if(!res.ok)throw Error(body.error);image=body.id;
      }
      chat.send(blocks,image);
    } catch(err) {setError(err.message || 'Upload failed. Try again.');}
    finally {inFlight.current=false;setUploading(false);}
  }
  return <main className="workspace">
    <aside className="rail"><h2>Rooms</h2><nav aria-label="Rooms">{rooms.map(r=><button key={r.id} disabled={uploading} aria-current={r.id===room?'page':undefined} onClick={()=>changeRoom(r.id)}>
      <span className="hash">#</span>{r.name}</button>)}</nav>
      <div className="self"><span className="avatar">{person.name.slice(0,1).toUpperCase()}</span><strong>{person.name}</strong><button disabled={uploading} onClick={leave}>Leave</button></div>
    </aside><section className="conversation" aria-label={selected.name}>
      <div className="room-head"><div><h1><span>#</span> {selected.name}</h1><p>{selected.description}</p></div>
      <span className={'connection '+(chat.state==='Connected'?'on':'')} role="status"><i/>{chat.state}</span></div>
      <div className="timeline" ref={timeline} role="log" aria-label="Messages" aria-live="polite" onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.clientHeight-el.scrollTop<80;}}>
        {!chat.messages.length && <div className="empty"><span className="room-glyph" aria-hidden="true">#</span><h2>{chat.state==='Connected'?'Start the conversation':'Opening the room…'}</h2>
          {chat.state==='Connected'&&<p>Send the first message in {selected.name}.</p>}</div>}
        {chat.messages.map(m=><Message key={m.id} m={m} ticket={chat.ticket}/>)}
      </div>
      <div className="compose-area"><div className="composer">
        <Editor key={revision} initial={draft.current} onChange={value=>{draft.current=value;keep(slot,value);}} disabled={busy} onSend={send}/>
        {file&&<div className="file-chip">{file.name}<button aria-label="Remove attachment" disabled={busy} onClick={()=>setFile(null)}>×</button></div>}
        <div className="sendbar"><input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{
          const f=e.target.files[0];e.target.value='';if(!f)return;
          if(f.size>5*1024*1024){setError('Choose an image up to 5 MiB.');return;}setFile(f);setError('');
        }}/><button className="attach" disabled={busy} onClick={()=>input.current.click()}>＋ Image</button>
        <span className="receipt" role="status">{uploading?'Uploading…':chat.pending?(chat.failure?'Failed':'Sending…'):receipt}</span>
        {chat.failure && chat.pending?<><button onClick={chat.edit}>Edit draft</button><button className="primary" disabled={chat.state!=='Connected'} onClick={chat.retry}>Retry</button></>:
        <button className="primary" disabled={busy||chat.state!=='Connected'} onClick={send}>Send <span aria-hidden="true">↑</span></button>}</div>
      </div>{(error||chat.failure)&&<p className="error" role="alert">{error||chat.failure}</p>}</div>
    </section></main>;
}
function App() {
  const [rooms,setRooms]=useState([]),[error,setError]=useState('');
  const [session,setSession]=useState(()=>read('relay.session'));
  async function load(){try{const r=await fetch('/api/rooms');if(!r.ok)throw Error();setRooms(await r.json());setError('');}catch{setError('Rooms could not be loaded.');}}
  useEffect(()=>{load();},[]);
  function select(s){keep('relay.session',s);setSession(s);}
  return <><header className="top"><div className="brand"><Mark/>Relay</div><Theme/></header>
    {error?<main className="join-wrap"><p role="alert">{error} <button onClick={load}>Try again</button></p></main>:
      rooms.length===0?<main className="join-wrap">Loading rooms…</main>:
      session?<Chat key={session.room+session.owner} room={session.room} rooms={rooms} person={session} changeRoom={room=>select({...session,room})} leave={()=>select(null)}/>:
      <Join rooms={rooms} join={(name,room)=>select({name,room,owner:makeKey()})}/>}</>;
}
createRoot(document.getElementById('root')).render(<App/>);
