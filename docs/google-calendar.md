# Connecting Google Calendar

The operator provides one Google Cloud OAuth client for all users through the `GOOGLE_CLIENT_ID`
and `GOOGLE_CLIENT_SECRET` environment variables. Without them, Google connectors show as
unavailable. With them, users only click **Install**, then **Connect**.

## Connect an account

1. Install **Google Calendar** from the **Connectors** page.
2. Click **Connect** and approve access in Google.
3. Optionally pick a default calendar; otherwise your primary one is used.

You can switch individual tools off per install, for example to allow creating events on your
personal calendar but not your work one.

Time zones need no setup. The assistant can pass one with each request, and otherwise your Google
Calendar time zone is used.

## Create the OAuth client

1. In the [Google Cloud console](https://console.cloud.google.com/), create or pick a project.
2. Enable the **Google Calendar API** (APIs & Services → Library).
3. Configure the OAuth consent screen (Google Auth Platform), see below.
4. Create an OAuth client of type **Web application**.
5. Add the redirect URI `${BASE_URL}/oauth/callback/google`. Google requires https except on
   `localhost`.
6. Set the client ID and secret as environment variables and restart mcpberth.

## Consent screen

- **Google Workspace:** choose **Internal**. Only your organisation can connect, and no verification
  is needed. This is the simplest option.
- **Personal accounts:** choose **External**. In **Testing** status only listed test users can
  connect, and Google expires refresh tokens after 7 days. A published but unverified app shows a
  warning screen and is limited in how many users it can have, because calendar access is a sensitive
  scope.

## Notes

- With a shared client, everyone who can sign in to mcpberth can connect through your Google app, so
  restrict who can sign in.
- Changing the client disconnects the accounts connected through it; users click **Connect** again.
