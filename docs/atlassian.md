# Jira and Confluence connectors

For Atlassian Cloud (`*.atlassian.net`). Self-hosted Jira and Confluence are not supported.

## Setup

1. Create an API token at
   [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens). Use a token
   **without scopes**: scoped tokens only work through a different address.
2. Install **Jira** or **Confluence** from the **Connectors** page, then enter the site URL
   (`https://yourteam.atlassian.net`), your account's email and the token.
3. Add `yourteam.atlassian.net:443` to `OUTBOUND_ALLOWED_HOSTS` (see
   [outbound connections](outbound.md)).

The token can do everything your account can, and expires on the date you chose when creating it.
Switch off the tools you do not need. Issues, pages and comments may be written by other people, so
treat what they say with care.

## Jira tools

`list_projects`, `search_issues`, `get_issue`, `list_issue_types`, `create_issue`, `update_issue`,
`search_users`, `add_comment`, `list_transitions` and `transition_issue`.

Descriptions and comments are read and written as plain text. Rewriting a description drops its
formatting.

## Confluence tools

`list_spaces`, `search`, `get_page`, `create_page`, `update_page`, `list_comments` and
`add_comment`.

Pages are read in Confluence's storage format. `update_page` replaces the whole body and needs the
version that was read, so it does not overwrite someone else's newer edit.
