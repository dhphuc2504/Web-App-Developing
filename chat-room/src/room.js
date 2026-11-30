import {useEffect,useRef,useState} from 'react';

export const makeKey=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
export function read(key) {
  try {return JSON.parse(sessionStorage.getItem(key));} catch {return null;}
}
export function keep(key,value) {
  if(value==null) sessionStorage.removeItem(key);
  else sessionStorage.setItem(key,JSON.stringify(value));
}

export function useRoom(person,room,onAck) {
  const slot='relay.pending.'+person.owner+'.'+room;
  const [messages,setMessages]=useState([]),[state,setState]=useState('Connecting');
  const [ticket,setTicket]=useState(''),[pending,setPending]=useState(()=>read(slot));
  const [failure,setFailure]=useState('');
  const socket=useRef(null),cursor=useRef(0),out=useRef(pending),ack=useRef(onAck);
  ack.current=onAck;
  function remember(value) {out.current=value;keep(slot,value);setPending(value);}
  function transmit(event) {
    if(socket.current?.readyState===WebSocket.OPEN) socket.current.send(JSON.stringify(event));
  }
  useEffect(()=>{
    let stopped=false,timer,attempts=0;
    function connect() {
      if(stopped)return;
      const ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/chat');
      socket.current=ws;
      ws.onopen=()=>transmit({type:'join',room,...person,after:cursor.current});
      ws.onmessage=({data})=>{
        if(stopped)return;
        const event=JSON.parse(data);
        if(event.type==='ready'){
          attempts=0;setTicket(event.ticket);setState('Connected');
          if(out.current)transmit(out.current);
        } else if(event.type==='error') {
          setFailure(event.error);
        } else {
          const batch=event.type==='history'?event.messages:[event.message];
          const fresh=batch.filter(m=>m.room===room && m.id>cursor.current);
          if(fresh.length){cursor.current=fresh.at(-1).id;setMessages(prev=>prev.concat(fresh));}
          if(event.type==='ack' && out.current?.key===event.message.key){
            remember(null);setFailure('');ack.current();
          }
        }
      };
      ws.onerror=()=>ws.close();
      ws.onclose=()=>{
        if(stopped)return;
        setTicket('');setState('Reconnecting');
        timer=setTimeout(connect,Math.min(500*2**attempts++,5000));
      };
    }
    connect();
    return ()=>{stopped=true;clearTimeout(timer);const ws=socket.current;ws.onopen=null;ws.onmessage=null;ws.onerror=null;ws.close();};
  },[room,person.owner,person.name]);
  function send(blocks,image) {
    if(out.current)return;
    const event={type:'send',room,key:makeKey(),blocks,image};
    remember(event);setFailure('');transmit(event);
  }
  return {messages,state,ticket,pending,failure,send,
    retry(){setFailure('');if(out.current)transmit(out.current);},
    edit(){remember(null);setFailure('');}
  };
}
