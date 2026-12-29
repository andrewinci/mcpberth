# Connecting Apple iCloud

There are three connectors: **iCloud Mail**, **iCloud Calendar** and **iCloud Contacts**. The operator
needs to set nothing up.

1. Turn on two-factor authentication for your Apple Account, if it is not already on.
2. At [account.apple.com](https://account.apple.com), open **Sign-In and Security → App-Specific
   Passwords** and create one.
3. Install a connector from the **Connectors** page, enter your address and that password, save, and
   click **Test**.

For Mail, use your iCloud Mail address (`@icloud.com`, `@me.com` or `@mac.com`). For Calendar and
Contacts, use the email you sign in to your Apple Account with.

## What the password can do

Apple does not limit an app-specific password to one service: each one can reach your mail, calendars
and contacts. mcpberth stores it encrypted. Revoke it at any time on the same Apple page.

`send_message` and `delete_contact` start switched off.

## Not available

Apple offers third parties no usable access to Reminders, Notes, iCloud Drive or Photos.

## Limits

- Changing a repeating event changes the whole series. Change its times in the Calendar app.
- New events are stored in UTC. Apple shows them in your device's time zone.
- Messages over 10 MB cannot be read, and attachments are only listed.
