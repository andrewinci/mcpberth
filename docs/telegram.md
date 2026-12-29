# Connecting Telegram

The Telegram connector uses a **bot**, not your personal account. It cannot read your chats: it sees
only messages sent to the bot, and in groups or channels where you add it.

1. In Telegram, message [@BotFather](https://t.me/BotFather), send `/newbot` and copy the token.
2. Install **Telegram** from the **Connectors** page, paste the token and save.
3. Send your bot a message, then ask your assistant to list Telegram messages.

## Restrict the chats

Anyone who finds your bot can message it, and those messages reach your assistant, where they could
try to make it act. Set **Allowed chats** to your own chat ID (shown by `list_messages`) so that
other chats are neither read nor written to.

## Limits

- Telegram keeps unread updates for 24 hours, and the connector sees at most the newest 100.
- Messages the bot sends are not listed.
- A bot with a webhook configured cannot be read this way.
- In groups, bots only see commands and replies unless privacy mode is turned off in BotFather.
