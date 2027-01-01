# Outbound connections

mcpberth only connects to what is listed in `OUTBOUND_ALLOWED_HOSTS`. This covers every connection
the process opens: connectors, custom MCP servers, OpenCode and single sign-on. Nothing is allowed by
default.

```sh
OUTBOUND_ALLOWED_HOSTS=myteam.cloudflareaccess.com:443,api.telegram.org:443,opencode.lan:4096
```

Each entry is `host:port`:

| Host                | Matches                                   |
| ------------------- | ----------------------------------------- |
| `api.example.com`   | That name only                            |
| `*.example.com`     | Any subdomain, but not `example.com`      |
| `192.168.1.5`       | That address, when a URL uses the address |
| `149.154.160.0/20`  | Addresses in the range                    |
| `[2001:b28:f23d::]` | IPv6 goes in brackets                     |

The port is a number, or `*` for any. Link-local addresses, which hold cloud metadata services, are
refused even if listed, including when an allowed name resolves to one.

A refused connection is logged as `Blocked outbound connection to host:port`. Use that to find what
is missing. A name you list is trusted to resolve wherever its DNS says, so list names whose DNS you
trust.

## What each part needs

| Part                           | Entries                                                            |
| ------------------------------ | ------------------------------------------------------------------ |
| Single sign-on                 | The host of `OIDC_ISSUER`, plus any other host its discovery names |
| Google Calendar                | `oauth2.googleapis.com:443`, `www.googleapis.com:443`              |
| Google Drive                   | `oauth2.googleapis.com:443`, `www.googleapis.com:443`              |
| Gmail                          | `oauth2.googleapis.com:443`, `gmail.googleapis.com:443`            |
| Google Tasks                   | `oauth2.googleapis.com:443`, `tasks.googleapis.com:443`            |
| iCloud Mail                    | `imap.mail.me.com:993`, `smtp.mail.me.com:587`                     |
| iCloud Calendar and Contacts   | `*.icloud.com:443`                                                 |
| Telegram bot                   | `api.telegram.org:443`                                             |
| Telegram (your account)        | Telegram's address ranges, below                                   |
| WhatsApp                       | `web.whatsapp.com:443`, `*.whatsapp.net:443`                       |
| Jira and Confluence            | `yourteam.atlassian.net:443`                                       |
| OpenCode, Seerr and custom MCP | Each server you want to allow                                      |

Telegram accounts connect to addresses rather than names:

```
149.154.160.0/20:443,91.108.4.0/22:443,91.108.8.0/22:443,91.108.12.0/22:443,91.108.16.0/22:443,91.108.56.0/22:443,91.105.192.0/23:443,185.76.151.0/24:443,[2001:b28:f23c::/48]:443,[2001:b28:f23d::/48]:443,[2001:b28:f23f::/48]:443,[2001:67c:4e8::/48]:443,[2a0a:f280::/32]:443
```
