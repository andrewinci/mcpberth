# Seerr connector

Finds films and series on a [Seerr](https://seerr.dev) server (or Overseerr or Jellyseerr), requests
them and follows the requests.

## Setup

1. In Seerr, copy the API key from **Settings → General**.
2. Install **Seerr** from the **Connectors** page, then enter the server URL and API key.
3. Add the server to `OUTBOUND_ALLOWED_HOSTS` (see [outbound connections](outbound.md)).

**The API key acts as the server's administrator**, whoever enters it. Requests are made as the
administrator and are normally approved at once, which starts a download. Only give the key to people
you would make administrators.

Use https or a private network: the key is sent with every request.

## Tools

`search`, `trending`, `get_media`, `list_requests`, `create_request`, `approve_request`,
`decline_request` and `delete_request`. The last three start switched off.
