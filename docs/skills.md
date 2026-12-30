# Skills

A skill is a named set of Markdown instructions that your assistant loads when a request calls for it.

- **Your skills:** write one on the **Skills** page, or paste a whole `SKILL.md`.
- **Catalog:** skills that ship with mcpberth, plus those other users of this server have shared. **Add**
  copies a skill into your own list, so later changes by its author do not affect you.
- **Sharing:** tick **Share in the catalog**. Everyone who can sign in can read it, so leave out
  anything private. Admins can remove a skill from the catalog.

## How clients see them

- A `skills__load` tool, which lists your skills and returns the instructions of the one asked for.
  This works in any client that supports tools.
- MCP prompts, which many clients show as slash commands.

Only single-file skills are supported: scripts and other bundled files are not.

A skill steers your assistant, so read a shared one before adding it.
