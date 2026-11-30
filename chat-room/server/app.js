import express from 'express';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {WebSocket, WebSocketServer} from 'ws';
import sharp from 'sharp';
import {canonicalContent, hasText, isKey, reject, rooms} from './content.js';
import {openStore} from './store.js';

export function createChat(directory) {
  const store = openStore(directory);
  const app = express();
  const server = http.createServer(app);
  const sockets = new WebSocketServer({noServer:true,maxPayload:128*1024});
  const tickets = new Map();
  const write = (ws,event) => ws.send(JSON.stringify(event));
  app.disable('x-powered-by');
  app.get('/api/rooms',(req,res)=>res.json(rooms));
  app.use('/api',(req,res,next)=>{
    res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    const ws = tickets.get(req.get('X-Room-Ticket') || req.query.ticket);
    if (!ws || ws.readyState !== WebSocket.OPEN) return res.status(403).json({error:'Reconnect to your room.'});
    req.member = ws.member;
    next();
  });
  app.post('/api/uploads',express.raw({type:()=>true,limit:'5mb'}),async(req,res)=>{
    const bytes = req.body;
    if (!Buffer.isBuffer(bytes) || !bytes.length) reject('Choose an image.');
    let output;
    try {
      const decoder = sharp(bytes,{limitInputPixels:24000000,failOn:'warning'});
      const meta = await decoder.metadata();
      if (!['jpeg','png','webp'].includes(meta.format) || (meta.pages || 1)>1) throw Error();
      output = await decoder.rotate().resize({width:1920,height:1920,fit:'inside',withoutEnlargement:true}).webp().toBuffer();
    } catch { reject('Choose a valid still JPEG, PNG or WebP up to 24 megapixels.'); }
    if (!tickets.has(req.member.ticket)) reject('Reconnect and retry your upload.',409);
    res.status(201).json({id:store.stage(req.member.room,req.member.owner,output)});
  });
  app.get('/api/images/:id',(req,res)=>{
    if (!isKey(req.params.id)) reject('Image unavailable.',404);
    res.sendFile(store.image(req.member.room,req.params.id));
  });
  app.use(express.static(fileURLToPath(new URL('../dist/',import.meta.url))));
  app.use((err,req,res,next)=>{
    const status = err.status || 500;
    res.status(status).json({error:status===413?'Images must be 5 MiB or smaller.':status<500?err.message:'The server could not complete the request.'});
  });
  server.on('upgrade',(req,socket,head)=>{
    let allowed = req.url==='/chat';
    if (req.headers.origin) {
      try { allowed &&= new URL(req.headers.origin).host===req.headers.host; } catch { allowed=false; }
    }
    if (!allowed) return socket.destroy();
    sockets.handleUpgrade(req,socket,head,ws=>sockets.emit('connection',ws));
  });
  sockets.on('connection',ws=>{
    ws.alive = true;
    ws.on('error',()=>ws.terminate());
    ws.on('pong',()=>{ws.alive=true;});
    ws.on('close',()=>tickets.delete(ws.member?.ticket));
    ws.on('message',(raw,binary)=>{
      let event;
      try {
        if (binary) reject('Use JSON events.');
        try { event=JSON.parse(raw); } catch { reject('Invalid JSON.'); }
        if (!ws.member) {
          if (event?.type!=='join' || !rooms.some(r=>r.id===event.room) || !isKey(event.owner) ||
              typeof event.name!=='string' || !event.name.trim() || event.name.trim().length>32 ||
              !Number.isSafeInteger(event.after) || event.after<0) reject('Enter a display name and choose a room.');
          const ticket=randomBytes(24).toString('hex');
          ws.member={room:event.room,owner:event.owner,name:event.name.trim(),ticket};
          tickets.set(ticket,ws);
          let cursor=event.after, batch;
          do {
            batch=store.history(event.room,cursor,event.owner);
            if (batch.length) {write(ws,{type:'history',messages:batch});cursor=batch.at(-1).id;}
          } while(batch.length===100);
          write(ws,{type:'ready',room:event.room,ticket});
          return;
        }
        if (event?.type!=='send' || event.room!==ws.member.room || !isKey(event.key)) reject('Send to the room you joined.');
        const blocks=canonicalContent(event.blocks);
        const image=event.image ?? null;
        if (image!==null && !isKey(image)) reject('Invalid image.');
        if (!image && !hasText(blocks)) reject('Write a message or attach an image.');
        const saved=store.save(ws.member,event.key,blocks,image);
        if (saved.fresh) {
          for (const peer of sockets.clients) {
            if (peer!==ws && peer.readyState===WebSocket.OPEN && peer.member?.room===ws.member.room)
              write(peer,{type:'message',message:{...saved.message,mine:peer.member.owner===ws.member.owner}});
          }
        }
        write(ws,{type:'ack',message:saved.message});
      } catch (err) {
        write(ws,{type:'error',key:event?.key,error:err.status?err.message:'Message could not be saved. Please retry.'});
        if (!ws.member || event?.type==='join') ws.close(1008,'Join failed');
      }
    });
  });
  const timer=setInterval(()=>{
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate();
      else {ws.alive=false;ws.ping();}
    }
    try {store.cleanup();} catch (err) {console.error('Upload cleanup:',err.message);}
  },30000);
  timer.unref();
  return {server,store,async close() {
    clearInterval(timer);
    for(const ws of sockets.clients) ws.terminate();
    sockets.close();
    await new Promise(resolve=>server.close(resolve));
    store.db.close();
  }};
}
