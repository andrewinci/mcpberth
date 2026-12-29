# Connecting WhatsApp

**WhatsApp (your account)** lets an assistant read your chats and reply as you. mcpberth joins your
account as a linked device, like WhatsApp Web. No operator setup is needed.

## Read this first

- WhatsApp has no official API for personal accounts. This uses the unofficial
  [Baileys](https://github.com/WhiskeySockets/Baileys) library, which is against WhatsApp's terms.
  **Your number can be limited or banned**, especially if it sends a lot or messages strangers.
- **Messages are stored on the server**, unlike with other connectors. They are encrypted with
  `MCPBERTH_ENCRYPTION_KEY`. Whoever controls the server and that key can read them and can act as you.
- Anyone can message you text aimed at your assistant. Be careful which other tools you give the same
  assistant, and keep sending off unless you need it.

## Link it

1. Install **WhatsApp (your account)** from the **Connectors** page.
2. Enter your phone number with its country code (`+441234567890`).
3. On your phone, open WhatsApp → **Settings → Linked devices → Link a device → Link with phone
   number instead**, and enter the code mcpberth shows.
4. Click **I've entered the code**.

`send_message` and `mark_read` start switched off. Turn them on per install. **Allowed chats** limits
what the assistant can see and write to; other chats are still stored.

## What the assistant can see

- The recent history your phone sends when linking, and messages from then on.
- Up to 200 messages per chat. Older ones are dropped.
- Text and captions. Photos, voice notes and files appear as `[image]`, `[audio]` and so on.
- `download_file` fetches one of them, up to 5 MB. Files are not kept on the server; the keys to
  fetch them are stored, encrypted, with the message. Whether your assistant can read a given type,
  such as a PDF or a voice note, depends on the client. Files received before downloads were
  supported have no keys: send them again, or disconnect and link again.
- View-once messages are not stored. Disappearing messages are hidden once they expire.

History arrives gradually, so give it a few minutes after linking.

## Disconnect

Click **Disconnect** on the install, or remove the device in WhatsApp under **Linked devices**. Both
delete the stored messages. Switching an install off hides its tools but keeps receiving messages
until the server restarts, so disconnect to stop that.
