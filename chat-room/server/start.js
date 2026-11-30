import path from 'node:path';
import {createChat} from './app.js';

const chat=createChat(path.resolve(process.env.CHAT_DATA || 'data'));
const port=Number(process.env.PORT || 3012);
chat.server.listen(port,'0.0.0.0',()=>console.log('Relay is ready at http://localhost:'+port));
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>chat.close());
