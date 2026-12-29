# Connecting Google Calendar

There are two ways to provide the Google Cloud OAuth client:

- **Shared (recommended for self-hosting):** the operator sets `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET`. Users only click **Install**, then **Connect**.
- **Per user:** each user enters their own client on the install page. With a shared client set, this
  is under **Advanced**.

## Create the OAuth client

1. In the [Google Cloud console](https://console.cloud.google.com/), create or pick a project.
2. Enable the **Google Calendar API** (APIs & Services → Library).
3. Configure the OAuth consent screen (Google Auth Platform), see below.
4. Create an OAuth client of type **Web application**.
5. Add the redirect URI `${BASE_URL}/oauth/callback/google`. Google requires https except on
   `localhost`.
6. Set the client ID and secret as environment variables and restart, or paste them into the install
   page, **Save**, then **Connect**.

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
