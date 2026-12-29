# Google connectors

Calendar, Gmail, Drive and Tasks share one Google Cloud OAuth client, set by the operator through the
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` environment variables. Without them they show as
unavailable.

## Connect an account

1. Install the connector from the **Connectors** page.
2. Click **Connect** and approve every permission Google asks for.
3. Optionally pick a default calendar or task list.

Each install connects its own account. You can switch individual tools off per install. Gmail's
`send_message` starts off, because an email you receive could try to talk the assistant into sending
one.

## Create the OAuth client

1. In the [Google Cloud console](https://console.cloud.google.com/), create or pick a project.
2. Under APIs & Services → Library, enable what you want to use: **Google Calendar API**, **Gmail
   API**, **Google Drive API**, **Google Tasks API**.
3. Configure the OAuth consent screen (Google Auth Platform), see below.
4. Create an OAuth client of type **Web application**.
5. Add the redirect URI `${BASE_URL}/oauth/callback/google`. Google requires https except on
   `localhost`.
6. Set the client ID and secret as environment variables and restart mcpberth.

## Permissions

| Connector | Scopes                         | Google's classification |
| --------- | ------------------------------ | ----------------------- |
| Calendar  | `calendar`                     | Sensitive               |
| Tasks     | `tasks`                        | Sensitive               |
| Gmail     | `gmail.modify`                 | Restricted              |
| Drive     | `drive.readonly`, `drive.file` | Restricted              |

## Consent screen

- **Google Workspace:** choose **Internal**. Only your organisation can connect, and no verification
  is needed. This is the simplest option.
- **Personal accounts:** choose **External**. In **Testing** status only listed test users can
  connect, and Google expires refresh tokens after 7 days. A published but unverified app shows a
  warning screen and has a user limit. Verifying an app with restricted scopes requires a security
  assessment.

## Notes

- With a shared client, everyone who can sign in to mcpberth can connect through your Google app, so
  restrict who can sign in.
- Changing the client disconnects the accounts connected through it; users click **Connect** again.
