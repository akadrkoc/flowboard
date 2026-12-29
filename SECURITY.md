# Security

## How accounts and sessions work

- Sessions are signed cookies. Each carries the `sessionVersion` the user had at login, and every API request and socket connection compares it with the database (`src/lib/sessionVersion.ts`). Changing the password or signing out on all devices raises the number, which ends all older sessions and closes open sockets.
- If the database is unreachable, requests are rejected with 503, but the session survives.
- The password is asked again to change it or to delete the account. Ten wrong attempts in 15 minutes block both.
- Invitations are valid for 7 days. The person becomes a member only after accepting while signed in with the invited address. The owner gets the same answer whether or not the address has an account.
- Registration, logins, password changes, ended sessions, invitations and changes to boards are written to the `AuditLog` collection, without passwords, tokens or the email typed into the login form.

## Known limits

- **Email addresses are not verified yet.** Anyone can register with an address that has no account and then accept invitations sent to it. An accepted invitation therefore does not prove who the person is. Check with them before sharing anything confidential.
- There is no password reset. Someone who forgot their password cannot get back in, and accounts created earlier with Google or GitHub have no password.
- Registration still reveals whether an address has an account.
- Rate limits are kept in memory: a restart resets them, and they only work with a single server.
- Deleting an account replaces the name in comments and activities. Entries such as "Assigned to NAME" written before this feature existed keep the name, and so does text that people typed themselves.
