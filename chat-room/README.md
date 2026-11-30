# Relay · Block 12

Relay is a real-time chat app with two persistent rooms, General and Random. Users enter a display name, choose a room and start talking. One host runs Node.js, SQLite and image storage.

## Run on Windows or macOS

Install Node.js 24. From a checkout, open a terminal in `chat-room`. From the submission ZIP, extract it first and open PowerShell or Terminal in the folder containing `package.json`.

```sh
npm ci
npm run build
npm start
```

Open [Relay](http://localhost:3012). Subsequent launches only require `npm start`. The app creates its data folder automatically. Docker and account credentials are unnecessary.

For a team demo, run the server on **one computer**. Teammates on the same trusted Wi-Fi open the host’s address in their browsers, for example `http://192.168.1.25:3012`. On a Windows host, run `ipconfig` and read the IPv4 address of the active Wi-Fi adapter. Keep the host awake and allow Node.js on the private network if Windows prompts. Starting separate servers creates separate conversations.

## Three-user demo

| Action | Expected result |
| --- | --- |
| In three fresh tabs, Alice and Bob join General and Minh joins Random. | Each tab displays its room name and **Connected**. |
| Alice writes a message, makes a word bold, attaches one small PNG and clicks **Send**. | Bob sees it immediately. Minh’s Random history stays unchanged. Alice sees **Sent**. |
| Minh switches to General, then back to Random. | General replays Alice’s message. Random shows its own history. |
| Close Bob’s tab, send another message as Alice, then rejoin General as Bob. | Both messages appear once. To demonstrate automatic reconnection in an open tab, stop the server with Ctrl+C, wait for **Reconnecting**, and run `npm start` again. |
| Select Dark or Light and reload. | The browser remembers the theme and the tab reopens its room. |
| Attach a text file renamed to `.png` alongside a draft and click Send. | The app reports the invalid image and keeps the draft. Replace or remove the attachment to continue. |

Enter starts a paragraph. Ctrl+Enter on Windows or Command+Enter on macOS sends. **Leave** returns to the name and room selector.

## HTTP and WebSocket specification

The browser uses the native WebSocket API and Node uses the `ws` package. History and live messages travel over the same ordered socket at `/chat`. This gives the handoff between replay and live delivery a single ordering point.

| Event | Direction | Fields and behavior |
| --- | --- | --- |
| `join` | Client → server | Display `name`, `room`, random browser-session `owner` key, and `after` cursor. A socket joins one room. Switching closes that socket and joins the new room. |
| `history`, then `ready` | Server → client | Replay records after the cursor in ascending ID order, up to 100 per frame. A zero cursor requests all history. The server queues the replay synchronously before accepting live sends. Ready supplies a connection-scoped image ticket. |
| `send` | Client → server | Joined `room`, random request `key`, formatted `blocks`, and optional staged `image` ID. Retries reuse the original key and payload. |
| `message` | Server → peers in room | Broadcast the committed record with its server ID, timestamp, author, blocks and image ID. |
| `ack` or `error` | Server → sender | Return the committed message or an error. An identical retry returns the existing record. |

HTTP keeps binary uploads off the chat stream. `GET /api/rooms` lists available rooms. `POST /api/uploads` accepts raw image bytes and the current socket’s `X-Room-Ticket` header and returns a staged image ID. `GET /api/images/:id?ticket=…` returns the attached image to a connection in its room. Closing the socket expires its ticket.

## Data and implementation choices

- **SQLite** gives the Windows or Mac host persistence without a separate database installation. The database is `data/chat.sqlite`. The `rooms` table contains the two fixed IDs. The `uploads` table stores image ID, room, submitting browser key and staging time. The `messages` table stores server ID, room, browser key, request key, display name, canonical JSON, optional image ID and timestamp. A unique constraint on (room, browser key, request key) prevents duplicate sends. Each image can be claimed by one message.
- **Delivery** begins with a SQLite commit. Only a successful insert is broadcast. Reconnecting clients request records after their last displayed ID and retry an unacknowledged send with its original key. A fresh join builds the history from zero. The composer displays uploading, sending, sent or failed and supports retry. Each tab keeps its room, text drafts and outstanding send in session storage. The theme uses local storage.
- **Rich text** uses Lexical 0.43.0 (MIT), bundled for offline use after installation. Package notices are in `vendor/LICENSES.txt`. The server stores an editor-independent JSON document. Paragraphs contain text runs. Bulleted and numbered lists contain arrays of runs. Only text, bold, italic and absolute HTTP(S) links survive normalization. The server strips control characters, checks sizes and rejects unsupported blocks and link protocols. React renders message strings as text.
- **Image storage** uses the host’s `data/uploads` folder for a simple single-server setup. Each message accepts one still JPEG, PNG or WebP, up to 5 MiB and 24 megapixels. Sharp decodes the actual bytes and writes a WebP up to 1920 pixels on the longest side. A staged upload belongs to its submitting browser and room. Cleanup runs on startup and periodically, removing unattached uploads older than 24 hours. Startup also removes orphan image files with no database record.

Optional process variables `PORT` and `CHAT_DATA` override the port and data directory. Preserve the entire data directory between runs.

## Test results and limits

Run `npm test`. The integration suite uses independent WebSocket clients, real HTTP requests, temporary SQLite databases and generated image files.

| Check | Observed result |
| --- | --- |
| Three browser tabs | Bob saw Alice’s message immediately. Minh saw it only after switching from Random to General. The displayed message matched one SQLite row. |
| Theme and upload failure in the browser | Dark mode survived a reload. A mislabeled PNG triggered an error and the typed draft remained in the composer. |
| Reconnect and lost acknowledgment | Replay recovered missed records. An identical retry returned the original ID with no duplicate row or broadcast. |
| Database write failure | A temporary test trigger rejected the insert. The message did not appear in storage or at the recipient. The same request succeeded after the trigger was removed. |
| Content and files | Tests rejected invalid image bytes, oversized uploads, unsupported blocks and unsafe URL schemes. They checked field stripping, attachment ownership and room isolation. The downloaded WebP matched the generated file. |
| Restart and cleanup | Reopening the server on the same directory restored both room histories and the attached image. Cleanup removed an expired unattached image and preserved the posted one. |

**Limits.** Display names can repeat. The system runs on one host. A fresh join loads the entire room history, so very long conversations increase memory use and replay time. Refreshing before a selected file has uploaded may require choosing it again. Browser testing used macOS. Physical Windows-to-Mac Wi-Fi testing remains for the team.
