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

2. Tell mcpberth which servers users may connect to, comma-separated, and restart it:

   ```sh
   OPENCODE_URLS=http://opencode.internal:4096
   ```

3. Install **OpenCode** from the **Connectors** page and enter the password.

Use https or a private network: the password is sent with every request.

## Tools

`list_projects`, `list_sessions`, `get_session`, `create_session`, `send_prompt`, `get_messages`,
`interrupt_session` and `reply_permission`. The last one starts switched off: it lets the assistant
approve actions the agent asks permission for.

`send_prompt` returns at once. The assistant checks `get_session` and `get_messages` for progress.
