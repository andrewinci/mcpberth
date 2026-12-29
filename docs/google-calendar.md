# Connecting Google Calendar

Each install uses your own Google Cloud OAuth client.

1. In the [Google Cloud console](https://console.cloud.google.com/), create or pick a project.
2. Enable the **Google Calendar API** (APIs & Services → Library).
3. Configure the OAuth consent screen (Google Auth Platform). For a personal Gmail account choose
   **External** and add yourself as a test user.
4. Create an OAuth client of type **Web application**.
5. Add the redirect URI shown on the install page: `${BASE_URL}/oauth/callback/google-calendar`.
   Google requires https except on `localhost`.
6. Paste the client ID and secret into the install page, **Save**, then **Connect**.

While the consent screen is in **Testing** status, Google expires refresh tokens after 7 days, and
you will have to reconnect. Publishing the app avoids this.
