# Connecting Telegram

There are two Telegram connectors.

|                  | **Telegram bot**                    | **Telegram (your account)**            |
| ---------------- | ----------------------------------- | -------------------------------------- |
| Acts as          | A bot                               | You                                    |
| Reads            | Messages sent to the bot, last 24 h | All your chats, including history      |
| Search           | No                                  | Yes                                    |
| Sign in          | Bot token from @BotFather           | Phone number, code and 2FA password    |
| Operator setup   | None                                | `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` |
| If it is misused | Only the bot is exposed             | Your whole Telegram account is         |

## Telegram (your account)

The operator does this once:

1. Sign in at [my.telegram.org](https://my.telegram.org), open **API development tools** and create
   an application.
2. Set `TELEGRAM_API_ID` and `TELEGRAM_API_HASH` and restart mcpberth.

Then each user installs the connector, enters their phone number (`+441234567890`), the code Telegram
sends, and their two-step verification password if they have one.

`send_message` and `mark_read` start switched off. Turn them on per install. You can also list
**Allowed chats** to limit what the assistant can see.

### Before you connect

- mcpberth stores a session, encrypted, that can do anything your account can. Whoever controls the
  server and its encryption key controls your Telegram.
- Telegram may limit or ban accounts that behave like automation, especially when sending a lot.
- Anyone can message you text aimed at your assistant. Be careful which other tools you give the same
  assistant, and keep sending off unless you need it.
- To revoke access, click **Disconnect**, or end the session in Telegram under Settings → Devices.

## Telegram bot

The bot cannot read your chats: it sees only messages sent to it, and in groups or channels where you
add it.

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot` and copy the token.
2. Install **Telegram bot** from the **Connectors** page, paste the token and save.
3. Send your bot a message, then ask your assistant to list Telegram messages.

Anyone who finds your bot can message it. Set **Allowed chats** to your own chat ID (shown by
`list_messages`) so that other chats are neither read nor written to.

- Telegram keeps unread updates for 24 hours, and the connector sees at most the newest 100.
- Messages the bot sends are not listed.
- A bot with a webhook configured cannot be read this way.
- In groups, bots only see commands and replies unless privacy mode is turned off in BotFather.
