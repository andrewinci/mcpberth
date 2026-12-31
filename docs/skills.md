# Skills

A skill is a named set of Markdown instructions that your assistant loads when a request calls for it.

- **Your skills:** write one on the **Skills** page, or paste a whole `SKILL.md`.
- **Catalog:** skills that ship with mcpberth, plus those other users of this server have shared. **Add**
  copies a skill into your own list, so later changes by its author do not affect you.
- **Sharing:** tick **Share in the catalog**. Everyone who can sign in can read it, so leave out
  anything private. Admins can remove a skill from the catalog.

## How clients see them

- Real skills, through the MCP
  [Skills extension](https://modelcontextprotocol.io/extensions/skills/overview), for clients that
  speak MCP 2026-07-28 and support it, such as Claude. Nothing has to be uploaded to the client.
- A `skills__load` tool, which lists your skills and returns the instructions of the one asked for.
  This works in any client that supports tools.
- MCP prompts, which many clients show as slash commands.

Your assistant can also manage them:

- `skills__list` lists your skills and their descriptions.
- `skills__save` creates a skill, or replaces one when asked to. It cannot share a skill or change one
  you have shared.

### Claude

Add mcpberth as a connector with your token in the `Authorization` header. Claude loads your skills
from it, may ask you to approve one (again after you edit it), and can take hours to show a change
in chats. It needs a paid plan and a model that supports connector skills; see
[Claude's documentation](https://claude.com/docs/connectors/building/skills#where-your-skills-load).

Only single-file skills are supported: scripts and other bundled files are not.

A skill steers your assistant, so read a shared one before adding it.
