import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import WebSocket from 'ws';
import sharp from 'sharp';
import {createChat} from '../server/app.js';

const key=()=>randomBytes(16).toString('hex');
const paragraph=text=>[{type:'paragraph',runs:[{text}]}];
const sendEvent=(room,text)=>({type:'send',room,key:key(),blocks:paragraph(text)});
async function harness(t) {
  const dir=await mkdtemp(path.join(tmpdir(),'relay-test-'));
  let app,url;
  async function start() {
    app=createChat(dir);
    app.server.listen(0,'127.0.0.1');
    await once(app.server,'listening');
    url='http://127.0.0.1:'+app.server.address().port;
  }
  await start();
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  async function join(name,room='general',owner=key(),after=0) {
    const ws=new WebSocket(url.replace('http','ws')+'/chat');
    const queue=[];
    let wake;
    ws.on('message',raw=>{queue.push(JSON.parse(raw));wake?.();});
    async function next(type){
      if(!queue.length){
        let timer;
        try{await new Promise((resolve,reject)=>{wake=resolve;timer=setTimeout(()=>reject(Error('Missing '+type)),2000);});}
        finally{wake=null;clearTimeout(timer);}
      }
      const event=queue.shift();
      if(type)assert.equal(event.type,type,JSON.stringify(event));
      return event;
    }
    const send=event=>ws.send(JSON.stringify(event));
    await once(ws,'open');
    send({type:'join',room,name,owner,after});
    const replay=[];
    let e;
    do {e=await next();if(e.type==='history')replay.push(...e.messages);}while(e.type==='history');
    assert.equal(e.type,'ready');
    return {send,next,ws,replay,queue,owner,ticket:e.ticket};
  }
  return {join,dir,get app(){return app;},get url(){return url;},async restart(){await app.close();await start();}};
}

test('three simultaneous participants, room isolation, durable IDs and reconnect',async t=>{
  const h=await harness(t);
  const [alice,bob,minh]=await Promise.all([h.join('Alice'),h.join('Bob'),h.join('Minh','random')]);
  const attempt=sendEvent('general','Hello from Alice');
  alice.send(attempt);
  const first=(await alice.next('ack')).message;
  const live=(await bob.next('message')).message;
  assert.equal(live.id,first.id);assert.equal(live.mine,false);assert.equal(first.mine,true);
  assert.equal(h.app.store.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
  minh.send({...attempt,room:'general'});await minh.next('error');
  const disconnected=once(alice.ws,'close');alice.ws.terminate();await disconnected;
  bob.send(sendEvent('general','While Alice was away'));
  const missed=(await bob.next('ack')).message;
  const again=await h.join('Alice','general',alice.owner,first.id);
  assert.deepEqual(again.replay.map(m=>m.id),[missed.id]);
  again.send(attempt);assert.equal((await again.next('ack')).message.id,first.id);
  again.send({...attempt,blocks:paragraph('different payload')});await again.next('error');
  bob.send(sendEvent('general','Barrier'));await bob.next('ack');await again.next('message');
  minh.send(sendEvent('random','Other room'));await minh.next('ack');
  assert.equal(minh.queue.length,0);assert.equal(bob.queue.length,0);
  await h.restart();
  const restored=await h.join('Bob','general',bob.owner);
  assert.deepEqual(restored.replay.map(m=>m.blocks[0].runs[0].text),['Hello from Alice','While Alice was away','Barrier']);
  assert.equal((await h.join('Minh','random')).replay.length,1);
});

test('a connection lost before acknowledgement can replay and retry exactly once',async t=>{
  const h=await harness(t);
  const a=await h.join('A'), b=await h.join('B');
  const attempt=sendEvent('general','One durable copy');
  a.ws.removeAllListeners('message');
  a.send(attempt);
  const live=(await b.next('message')).message;
  a.ws.terminate();
  const back=await h.join('A','general',a.owner);
  assert.deepEqual(back.replay.map(m=>m.id),[live.id]);
  back.send(attempt);assert.equal((await back.next('ack')).message.id,live.id);
  assert.equal(h.app.store.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,1);
});

test('a failed database insert never broadcasts and the same request succeeds on retry',async t=>{
  const h=await harness(t);
  const a=await h.join('A'), b=await h.join('B');
  h.app.store.db.exec("CREATE TEMP TRIGGER fail_insert BEFORE INSERT ON messages BEGIN SELECT RAISE(ABORT,'simulated write failure'); END;");
  const attempt=sendEvent('general','Retry me');
  a.send(attempt);await a.next('error');
  assert.equal(h.app.store.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n,0);
  h.app.store.db.exec('DROP TRIGGER fail_insert');
  a.send(attempt);const ack=await a.next('ack');
  assert.equal((await b.next('message')).message.id,ack.message.id);
  b.send(sendEvent('general','Barrier'));await b.next('ack');assert.equal(b.queue.length,0);
});

test('formatted content and image match database and stored file, including after restart',async t=>{
  const h=await harness(t);
  const a=await h.join('A'), b=await h.join('B'), c=await h.join('C','random');
  const post=(ticket,body)=>fetch(h.url+'/api/uploads',{method:'POST',headers:{'content-type':'image/png','x-room-ticket':ticket},body});
  const png=await sharp({create:{width:12,height:15,channels:3,background:'green'}}).png().toBuffer();
  assert.equal((await post(c.ticket,Buffer.from('invalid image bytes'))).status,400);
  assert.equal((await post(a.ticket,Buffer.alloc(5*1024*1024+1))).status,413);
  assert.equal((await post('',png)).status,403);
  const {id}=await (await post(a.ticket,png)).json();
  const imageURL=ticket=>h.url+'/api/images/'+id+'?ticket='+ticket;
  assert.equal((await fetch(imageURL(a.ticket))).status,404);
  const event={...sendEvent('general','unused'),image:id,blocks:[
    {type:'paragraph',runs:[{text:'Hello',bold:true,italic:true,unknown:'discard'}]},
    {type:'number',items:[[{text:'A link',href:'https://example.org'}]]},
    {type:'bullet',items:[[{text:'Item two'}]]}
  ]};
  b.send(event);await b.next('error');
  a.send({...event,image:[id,id]});await a.next('error');
  a.send({...event,blocks:[{type:'unsupported',items:[]}]});await a.next('error');
  a.send({...event,blocks:[{type:'paragraph',runs:[{text:'unsupported URL',href:'urn:example:fixture'}]}]});await a.next('error');
  a.send(event);const saved=(await a.next('ack')).message;
  assert.equal((await b.next('message')).message.image,id);
  assert.equal(saved.blocks[0].runs[0].unknown,undefined);
  assert.equal(saved.blocks[1].items[0][0].href,'https://example.org/');
  const record=h.app.store.db.prepare('SELECT blocks,image FROM messages').get();
  assert.deepEqual(JSON.parse(record.blocks),saved.blocks);assert.equal(record.image,id);
  const file=await readFile(path.join(h.dir,'uploads',id+'.webp'));
  assert.equal((await sharp(file).metadata()).format,'webp');
  assert.deepEqual(Buffer.from(await (await fetch(imageURL(b.ticket))).arrayBuffer()),file);
  assert.equal((await fetch(imageURL(c.ticket))).status,404);
  await post(a.ticket,png);
  h.app.store.db.exec('UPDATE uploads SET created=0');
  h.app.store.cleanup();
  assert.deepEqual(await readdir(path.join(h.dir,'uploads')),[id+'.webp']);
  await h.restart();
  const back=await h.join('B');
  assert.equal(back.replay[0].image,id);
  assert.deepEqual(Buffer.from(await (await fetch(imageURL(back.ticket))).arrayBuffer()),file);
});
