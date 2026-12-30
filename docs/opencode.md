# OpenCode connector

Lets an assistant start sessions on an [OpenCode](https://opencode.ai) V2 server, send them prompts
and read the replies.

**This runs code.** Anyone who can use the connector with the server password can make the agent run
commands on that machine, within OpenCode's own permission settings.

## Setup

1. Start a server with a fixed password:

   ```sh
   OPENCODE_PASSWORD=choose-a-long-one opencode serve --hostname 0.0.0.0 --port 4096
   ```

2. Install **OpenCode** from the **Connectors** page, then enter the server URL and password.

The URL must be reachable from mcpberth, not just from your browser. Each user sets their own, so
anyone who can sign in can make mcpberth send requests to hosts on its network. Only let in people
you trust with that.

Use https or a private network: the password is sent with every request.

The server must be listed in `OUTBOUND_ALLOWED_HOSTS` (see [outbound connections](outbound.md)).

## Tools

`list_projects`, `list_sessions`, `get_session`, `create_session`, `send_prompt`, `get_messages`,
`interrupt_session` and `reply_permission`. The last one starts switched off: it lets the assistant
approve actions the agent asks permission for.

`send_prompt` returns at once. The assistant checks `get_session` and `get_messages` for progress.
