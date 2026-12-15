# Tertúlia Zanza (TZ)

An app for groups of friends, built with React, TypeScript, and Vite. Supabase supports accounts, profiles, and shared groups. A browser demo lets you try the app without a Supabase project. See the [requirements and UML diagrams](Tertulia-Requirements-UML.md) for the planned features and data model.

## Run locally

With Node.js 22.12 or later, run these commands from the project directory.

```bash
npm ci
npm run dev
```

Open [the local app](http://127.0.0.1:5173/). Run `npm run build` to type-check the project and generate the production build in `dist/`. Run `npm test` to execute the unit tests once, or `npm run test:watch` while working.

## Install as an app (PWA)

Production builds register a service worker. Install the app from the browser's install action in Chrome or Edge, or from **Share → Add to Home Screen** in Safari. The installed app opens in its own window with the Tertúlia Zanza icon.

- The app shell, hashed scripts, styles, fonts and icons are precached during the build. Previously visited photographs are cached at runtime. The interface remains available offline, but Supabase reads and writes need a connection.
- When a new version is ready, the app shows **Há uma nova versão da Tertúlia.** Choose **Atualizar** to load it. The old version keeps working until then.
- Push notifications are not part of this phase. They will only be added together with VAPID keys and a notification plan.
- To test the worker locally, run `npm run build` and then `npm run preview`. The development server does not register a service worker, so stale caches do not interfere with `npm run dev`.
- [public/manifest.webmanifest](public/manifest.webmanifest) defines the install metadata and shortcuts. [public/sw.js](public/sw.js) contains the worker, and [build/pwa.ts](build/pwa.ts) injects the precache list and a content-based version during the build. The icons in `public/icons/` are generated from the Zanza mark.

## Connect Supabase

1. Create a Supabase project for TZ. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` to the project URL and `VITE_SUPABASE_PUBLISHABLE_KEY` to its publishable key. The legacy `anon` key also works in that variable. Vite includes these values in the browser bundle, so keep Supabase secret and `service_role` keys out of all `VITE_` variables. Restart the dev server after editing `.env.local`. [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys) · [Vite environment variables](https://vite.dev/guide/env-and-mode)
2. Apply the pending migrations in the order below. An existing project with the profiles migration applied starts at the shared groups migration. Choose the **SQL Editor** to run each pending file individually, or use the Supabase CLI to apply all pending files in order. If the checkout has no Supabase CLI configuration, run `supabase init` before the CLI commands. [Supabase migration deployment](https://supabase.com/docs/guides/deployment/database-migrations)

   1. [20261201000000_create_profiles.sql](supabase/migrations/20261201000000_create_profiles.sql) sets up account profiles and the signup trigger.
   2. [20261201001000_create_shared_groups.sql](supabase/migrations/20261201001000_create_shared_groups.sql) adds group storage, membership and administration tables, and group management functions.
   3. [20261201002000_add_group_admissions.sql](supabase/migrations/20261201002000_add_group_admissions.sql) adds the join, admission vote, and final decision functions.
   4. [20261201004000_add_profile_avatars.sql](supabase/migrations/20261201004000_add_profile_avatars.sql) creates the private avatar bucket and allows each authenticated account to manage its own avatar.
   5. [20261202000000_add_first_president_nominations.sql](supabase/migrations/20261202000000_add_first_president_nominations.sql) adds presidential drafts, invitation acceptance, and activation by the creator.
   6. [20261202001000_manage_drafts_and_leave_groups.sql](supabase/migrations/20261202001000_manage_drafts_and_leave_groups.sql) adds creator-only draft editing and deletion and lets members leave groups.
   7. [20261202002000_add_handover_and_shared_events.sql](supabase/migrations/20261202002000_add_handover_and_shared_events.sql) adds leadership handovers, shared calendars, and RSVPs.
   8. [20261202003000_queue_event_reminder_emails.sql](supabase/migrations/20261202003000_queue_event_reminder_emails.sql) prepares email deliveries for eligible event attendees.
   9. [20261202004000_add_mp4_anthems.sql](supabase/migrations/20261202004000_add_mp4_anthems.sql) adds private MP4 anthem storage and raises the constitution limit to 8,000 characters.
   10. [20261202005000_add_group_official_content.sql](supabase/migrations/20261202005000_add_group_official_content.sql) adds officeholder permissions, shared decree proposals and publications, and official communications.
   11. [20261202006000_add_official_notifications.sql](supabase/migrations/20261202006000_add_official_notifications.sql) adds in-app notices for new publications and pending decree proposals.
   12. [20261202007000_allow_officers_to_publish_communications.sql](supabase/migrations/20261202007000_allow_officers_to_publish_communications.sql) allows appointed ministers and councilors to publish official communications.
   13. [20261202008000_add_shared_elections.sql](supabase/migrations/20261202008000_add_shared_elections.sql) adds shared election proposals, secret voting, automatic tallying, and executive history.
   14. [20261202009000_add_zanza_award.sql](supabase/migrations/20261202009000_add_zanza_award.sql) adds the annual Zanza de Ouro award, secret ballots, and award history.
   15. [20261202010000_add_zanza_award_notifications.sql](supabase/migrations/20261202010000_add_zanza_award_notifications.sql) adds member notifications when a Zanza de Ouro round opens or records a winner.
   16. [20261202011000_limit_executive_offices.sql](supabase/migrations/20261202011000_limit_executive_offices.sql) caps ministries and royal council seats at four and lets existing executives above the cap reduce their offices.
   17. [20261202012000_add_elected_zanza_council.sql](supabase/migrations/20261202012000_add_elected_zanza_council.sql) adds presidential nominations, secret individual votes, annual terms, and Council results.
   18. [20261202013000_add_group_expulsions.sql](supabase/migrations/20261202013000_add_group_expulsions.sql) adds group-specific expulsions, secret ballots, and re-entry enforcement.
   19. [20261202014000_add_expulsion_notifications.sql](supabase/migrations/20261202014000_add_expulsion_notifications.sql) adds expulsion ballot alerts for eligible voters and result alerts for members.
   20. [20261202015000_add_group_motions.sql](supabase/migrations/20261202015000_add_group_motions.sql) adds Article 8 confidence and censure motions, plenary quorum checks, secret ballots, and executive outcomes.
   21. [20261202016000_add_online_motions_and_notifications.sql](supabase/migrations/20261202016000_add_online_motions_and_notifications.sql) adds online motion quorum, optional attendance statistics, and motion notices in the notification bell.
   22. [20261202017000_add_constitution_ballots.sql](supabase/migrations/20261202017000_add_constitution_ballots.sql) adds secret constitution ballots, a two-thirds approval threshold, and shared version history.
   23. [20261202018000_add_constitution_and_admission_notifications.sql](supabase/migrations/20261202018000_add_constitution_and_admission_notifications.sql) adds notification links for constitution ballots, admission votes and decisions, and direct entries.
   24. [20261202019000_add_presidential_terms.sql](supabase/migrations/20261202019000_add_presidential_terms.sql) adds the 12-month presidential term, eligibility for regular elections, and first Council slates.
   25. [20261202020000_add_election_notifications_and_avatar_initials.sql](supabase/migrations/20261202020000_add_election_notifications_and_avatar_initials.sql) adds election reminders and deep links, and optional profile initials.
   26. [20261202021000_add_configurable_group_terms.sql](supabase/migrations/20261202021000_add_configurable_group_terms.sql) adds terms of 1 to 12 months and regular elections and reminders for both leadership models.
   27. [20261202022000_align_council_terms_and_share_avatars.sql](supabase/migrations/20261202022000_align_council_terms_and_share_avatars.sql) synchronizes Council terms with the presidency and shares profile photos with authorized group viewers.
   28. [20261202023000_add_council_term_notifications.sql](supabase/migrations/20261202023000_add_council_term_notifications.sql) adds Council term-end and first-slate notifications.
   29. [20261202024000_keep_pending_admission_vote_notifications.sql](supabase/migrations/20261202024000_keep_pending_admission_vote_notifications.sql) keeps admission vote notices available to members who still need to vote while a request is pending.
   30. [20261202025000_add_agenda_polls.sql](supabase/migrations/20261202025000_add_agenda_polls.sql) adds group and event polls with secret votes and notification links.
   31. [20261202026000_share_activity_and_complete_notices.sql](supabase/migrations/20261202026000_share_activity_and_complete_notices.sql) shares event posts and anonymous gossip, enforces the daily limit, and adds missing governance notices.
   32. [20261202027000_add_member_journeys.sql](supabase/migrations/20261202027000_add_member_journeys.sql) adds group member journeys with membership events and executive appointments.
   33. [20261202028000_lock_admission_votes_and_prioritize_requests.sql](supabase/migrations/20261202028000_lock_admission_votes_and_prioritize_requests.sql) locks confirmed admission votes and prioritizes requests requiring action in the notification bell.
   34. [20261202029000_reconcile_member_appointment_journeys.sql](supabase/migrations/20261202029000_reconcile_member_appointment_journeys.sql) reconstructs verified presidential and minister appointments in member journeys.
   35. [20261202030000_backfill_current_minister_journeys.sql](supabase/migrations/20261202030000_backfill_current_minister_journeys.sql) saves existing minister assignments that have no recorded appointment date.
   36. [20261202031000_queue_state_communication_emails.sql](supabase/migrations/20261202031000_queue_state_communication_emails.sql) queues email for new state communications while preserving in-app alerts.
   37. [20261202032000_date_legacy_minister_journeys.sql](supabase/migrations/20261202032000_date_legacy_minister_journeys.sql) dates recovered minister assignments while preserving verified election dates. It requires the minister backfill migration in step 35.
   38. [20261202033000_add_presidential_mandate_nicknames.sql](supabase/migrations/20261202033000_add_presidential_mandate_nicknames.sql) opens nominations for outgoing presidents at the end of a regular mandate, adds anonymous voting and bell links, and records the winner in executive history and the member journey.
   39. [20261202034000_expose_group_founding_dates.sql](supabase/migrations/20261202034000_expose_group_founding_dates.sql) exposes an optional historical founding date without changing the app creation time or the active mandate.
   40. [20261203000000_schedule_and_accredit_zanza_awards.sql](supabase/migrations/20261203000000_schedule_and_accredit_zanza_awards.sql) schedules the December ballot, closes it when all current members vote or at the deadline, and adds presidential accreditation and opening and closing alerts.
   41. [20261210000000_publish_zanza_award_results.sql](supabase/migrations/20261210000000_publish_zanza_award_results.sql) freezes the governance model and electorate of each edition, keeps the tally private to the sitting leader, adds presidential publication and the king's final vote, and publishes anarchy results on 1 January and pending results on 1 February.
   42. [20261211000000_add_recurring_group_events.sql](supabase/migrations/20261211000000_add_recurring_group_events.sql) adds recurring event series, materialized occurrences, scoped series edits and cancellations, and the daily extension cron.

   ```sh
   supabase login
   supabase link
   supabase db push --remote
   ```

   The SQL Editor applies the SQL outside the CLI migration history. If you switch to the CLI later, link to the same project and check `supabase migration list --remote` before pushing. For each missing history entry whose full SQL file has already been applied, record that version with `supabase migration repair <version> --status applied --remote`. Then use `supabase db push --remote` for pending migrations. [Migration history repair](https://supabase.com/docs/guides/deployment/database-migrations#step-3-if-the-migration-history-table-is-wrong)

3. In **Authentication → Sign In / Providers → Email**, enable email sign-up and **Confirm email**. Keep **Secure email change** enabled so an address change requires confirmation at both the current and new addresses. Enable **Require current password when changing password** so Supabase validates the existing password before updating it. Use the account email templates below with their `{{ .ConfirmationURL }}` links. [Supabase Auth configuration](https://supabase.com/docs/guides/auth/general-configuration) · [Email templates](https://supabase.com/docs/guides/auth/auth-email-templates) · [Email changes](https://supabase.com/docs/reference/javascript/v1/auth-update) · [Password security](https://supabase.com/docs/guides/auth/password-security#require-current-password-when-changing-password)
4. In **Authentication → URL Configuration**, set **Site URL** to `http://127.0.0.1:5173/` for a local-only project or `https://your-app.vercel.app/` for a deployed project. Add the exact confirmation URLs below to **Redirect URLs** for the environments you use. Replace `your-app.vercel.app` with the actual deployment domain. If one project serves both environments, keep the production **Site URL** and add both confirmation URLs. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)

   | Environment | Redirect URL |
   | --- | --- |
   | Local | `http://127.0.0.1:5173/?auth=confirm` |
   | Vercel | `https://your-app.vercel.app/?auth=confirm` |

5. To open registration to the public with email confirmation, configure custom SMTP in the Supabase project. Supabase's built-in mail service is rate-limited and delivers only to team members in the project's organization. [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

Use the app's registration form, which supplies the required profile details. Verify the setup by confirming a registration email, signing in, saving profile details, and signing out. Supabase Auth manages passwords and email addresses. PostgreSQL row-level security limits reads and updates of personal profile details to the signed-in owner. Demo accounts and their credentials stay in browser storage.

### Temporary pilot before SMTP

In **Authentication → Sign In / Providers → Email**, turn **Confirm email** off for the pilot and save. A successful registration signs the user in immediately. Treat pilot email addresses as self-reported. Supabase marks them as confirmed without sending a verification email. After custom SMTP is ready, turn **Confirm email** back on and test the confirmation link with a fresh registration. [Supabase Auth configuration](https://supabase.com/docs/guides/auth/general-configuration)

### Enable password recovery

After configuring custom SMTP, add `https://your-app.vercel.app/?auth=recovery` to **Authentication → URL Configuration → Redirect URLs**. Use `http://127.0.0.1:5173/?auth=recovery` for local testing. Apply the **Reset password** template below with its `{{ .ConfirmationURL }}` link. Password recovery is enabled by default. If the deployment has no custom SMTP yet, set `VITE_PASSWORD_RECOVERY_ENABLED=false` in the relevant Vercel environment and redeploy. For local testing, add the same variable to `.env.local` when you need to disable it and restart Vite. Verify that a recovery link opens the new password form and that the account can sign in with the new password. [Supabase password recovery](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail)

New passwords in the app require at least eight characters with uppercase and lowercase letters, two digits, and a symbol. These checks apply to registration, password changes, and recovery. The requirements are shown while typing.

### Configure Gmail for account emails

1. In **Authentication → Emails → SMTP Settings**, enable custom SMTP. Set the sender email and SMTP username to the full Gmail address, the sender name to `Tertúlia Zanza`, the host to `smtp.gmail.com`, the port to `465`, and the SMTP password to the Google app password. Enter credentials directly in the dashboard. [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) · [Google SMTP in Supabase](https://supabase.com/kb/troubleshooting/using-google-smtp-with-supabase-custom-smtp-ZZzU4Y)
2. Set **Site URL** to the public app. Allow both `/?auth=confirm` and `/?auth=recovery` on that origin in **Redirect URLs**. Enable **Confirm email** for the Email provider. For the hosted TZ project, the origin is `https://tertulia-zanza.vercel.app`. [Supabase Auth redirects](https://supabase.com/docs/guides/auth/redirect-urls)
3. Password recovery is enabled by default. If `VITE_PASSWORD_RECOVERY_ENABLED=false` was set earlier in the Vercel Production environment, remove it or change it to `true` and deploy again. Verify delivery by registering a fresh account and using **Esqueci-me da palavra-passe** on a test account. Existing pilot accounts already marked as confirmed keep that status. [Vercel environment variables](https://vercel.com/docs/environment-variables/managing-environment-variables)

### Enable event reminder emails

1. Apply the shared calendar and reminder queue migrations above. The app can show reminder notifications once those migrations and the frontend release are live.
2. In **Edge Functions → Secrets**, set `EVENT_SMTP_USER` to the Gmail address, `EVENT_SMTP_PASSWORD` to its app password, `EVENT_APP_URL` to the public app URL, and `EVENT_REMINDER_SECRET` to a password-manager-generated random value of at least 32 characters. Keep this value separate from the Gmail password. [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
3. In **Edge Functions**, deploy a function named `send-event-reminders` using [the function source](supabase/functions/send-event-reminders/index.ts). Set **Verify JWT** off for this function. The function checks the secret in the `x-reminder-secret` header before it touches the queue. With the CLI, use `supabase functions deploy send-event-reminders --project-ref <project-ref> --no-verify-jwt`. [Dashboard deployment](https://supabase.com/docs/guides/functions/quickstart-dashboard) · [Function configuration](https://supabase.com/docs/guides/functions/function-configuration)
4. In **Vault**, add `event_reminder_project_url` with the Supabase Project URL and `event_reminder_secret` with the same random value as `EVENT_REMINDER_SECRET`. Run the [Cron setup SQL](supabase/enable_event_reminder_cron.sql) in the SQL Editor. The `tz-event-reminders` job checks for due reminders every five minutes. Review the function invocation status in the dashboard. [Supabase scheduled functions](https://supabase.com/docs/guides/functions/schedule-functions)
5. To check SMTP without sending a message, invoke the function from the dashboard with a POST body of `{"checkSmtp":true}` and the private `x-reminder-secret` header. Expect `{"smtpReady":true}`. Then create a private test event within the next 24 hours and answer **Sim** with a test account that can receive mail. Confirm the notification and check the inbox after the next job run.
   If the SMTP test returns HTTP 502, use its `code`, `responseCode`, and `timeoutType` fields to identify the failure. Gmail responses `534` and `535` indicate an authentication problem. Check that the Gmail address and app password belong to the same account. [Gmail SMTP codes](https://support.google.com/mail/answer/3726730) · [Nodemailer error reference](https://nodemailer.com/errors)

### Apply the Tertúlia Zanza email templates

- In the hosted project's **Authentication → Email Templates**, paste [the signup template](supabase/templates/confirm-signup.html) into **Confirm sign up** and use the subject `Confirma o teu e-mail · Tertúlia Zanza`. This is the welcome and activation email.
- Paste [the address change template](supabase/templates/confirm-email-change.html) into **Change email address** and use the subject `Confirma a alteração de e-mail · Tertúlia Zanza`. Preserve the confirmation URL placeholder in both templates and disable link rewriting if your SMTP provider offers tracking. [Supabase Auth templates](https://supabase.com/docs/guides/auth/auth-email-templates)
- Paste [the recovery template](supabase/templates/reset-password.html) into **Reset password** and use the subject `Recupera a tua palavra-passe · Tertúlia Zanza`. Preserve its `{{ .ConfirmationURL }}` link, then request recovery from the app with a test account.
- Under **Security notifications**, enable **Password changed** and **Email address changed** individually. Use [the password change notice](supabase/templates/password-changed.html) with the subject `A tua palavra-passe foi alterada · Tertúlia Zanza` and [the email change notice](supabase/templates/email-changed.html) with `O teu e-mail foi alterado · Tertúlia Zanza`. Save each template, then complete each change on a test account. The email change notice is sent separately from the request to confirm the new address. [Supabase security notifications](https://supabase.com/docs/guides/auth/auth-email-templates)
- Deploy the latest [`send-event-reminders` source](supabase/functions/send-event-reminders/index.ts) to update the group communication and award messages. The worker sends both HTML and text and links directly to the corresponding group record.
- Test signup with a new address you control. Then change that test account's address to a second unused one you control. With **Secure email change** enabled, complete the links at both addresses.
- During the December voting window, create a private Presidência test group with one confirmed account. Open **Zanza de Ouro** and wait for its opening email before casting the sole ballot. That vote closes the round; as president, publish the result to test the result email without touching another group. Publish a communication in the same private group to test the remaining group email. The email job polls every five minutes.
- To investigate spam placement, open a received message in Gmail and choose **Show original**. Compare the From address and the SPF, DKIM, and DMARC results for signup mail and group mail. Share only the authentication results when troubleshooting. [Gmail message headers](https://support.google.com/mail/answer/29436?hl=en) · [Gmail sender guidelines](https://support.google.com/mail/answer/81126?hl=en)

### Enable state communication emails

1. Apply the state communication email migration after setting up the event reminder emails.
2. Deploy the updated [`send-event-reminders` function source](supabase/functions/send-event-reminders/index.ts) over the existing Supabase Edge Function. It uses the same secrets and scheduled job, which runs every five minutes.
3. Publish a new communication in a test group. Members with confirmed e-mail addresses should receive the message and a link that opens it. The communication should also appear in the in-app notification bell. The function reports communication delivery counts under `communications`.

### Enable Zanza de Ouro emails

1. Apply the annual award migrations in the Supabase SQL Editor. The scheduler also opens the current edition for eligible groups when applied during the December voting window. The publication migration keeps historical results visible and preserves votes in an edition that is already open.
2. Deploy [the updated `send-event-reminders` source](supabase/functions/send-event-reminders/index.ts) over the existing Supabase Edge Function. Keep the existing SMTP secrets and scheduled invocation. The function reports award email delivery counts under `awards`.

### Deploy to Vercel

1. In Vercel, create a **New Project**, connect GitHub, and choose **Import** for the existing repository. Select the **Vite** preset, use the repository root, and set `npm run build` as the build command and `dist` as the output directory. [Import a Git repository](https://vercel.com/docs/git#deploying-a-git-repository) · [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)
2. Before deploying, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` under **Environment Variables**, using the same project URL and publishable key as in `.env.local`. For an existing Vercel project, add these values to the **Production** environment in **Settings → Environment Variables**, save, and redeploy. [Vercel environment variables](https://vercel.com/docs/environment-variables/managing-environment-variables)
3. Click **Deploy**, then use the actual Vercel domain in the Supabase **Site URL** and confirmation redirect from step 4. Add the confirmation redirect for each preview domain where email confirmation will be tested. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)

### Account modes

| Configuration | Behavior |
| --- | --- |
| Valid Supabase URL and public key | Supabase Auth, profiles, and shared groups |
| Both Supabase variables empty with `npm run dev` | Browser demo |
| Both Supabase variables empty in a production build by default | Configuration required |
| Both Supabase variables empty with `VITE_ACCOUNT_MODE=demo` | Browser demo, including production builds |
| Only one Supabase variable set, or invalid configuration | Configuration required |

## Shared groups in Supabase

- When creating a presidential group, choose whether to become its first president or invite someone. The invited person signs in or registers from the nomination link, accepts, and shares the displayed confirmation code with the creator. Enter the code in **Rascunhos** to activate the group with the nominee as president and the creator as a founding member. Rotating the invitation invalidates the previous link and acceptance. Normal admission rules apply once the group is active.
- The creator can edit or delete a presidential draft before activation. Saving changes replaces the nomination link and resets any previous acceptance.
- Members can leave via **Visão geral → Sair do grupo**. Leaving removes current office assignments, any executive delegation, and votes on pending admission requests. Rejoining follows the group's usual admission rules. The sitting president or king must hand over the role before leaving.
- Signed-in accounts can find public groups in **Descobrir** and join directly from their public group page or with a valid invitation code. The app uses the group ID when joining from discovery. Private groups require a valid code. Entry is immediate in private Anarchy groups.
- Private presidential groups and republics with a king create an admission request. Current members vote in **Convites**. A confirmed vote is locked and the panel shows a receipt. A threshold of 51% of current members, rounded up, applies. Votes against at that threshold reject the request. Votes in favor at that threshold put it before the current president or king for a final decision. Applicants can follow their own requests in **Os meus pedidos de entrada**.
- Ministers and councilors can create, edit, and cancel group events, update the overview's name, description, photograph, flag, and anthem, and publish official communications. They can submit new decrees for approval. Ordinary members can read published decrees and communications. In an assembly every member can exercise these permissions and publish directly.
- A group can have up to four ministries or four royal council seats. Vacant and nested ministry positions count toward the cap. Any existing executive above the cap retains its current offices and can remove the excess in **Executivo → Cargos e titulares**.
- In presidential groups, the ministries make up the **Conselho Zanza**. In the first slate of a newly elected president's term, the president nominates four members when there are four available ministries and four eligible people, or fills the available places in a smaller group. Each nominee needs more secret yes votes than no votes in an individual online ballot. Results appear when voting closes. Ministers serve until the president's term ends, including when a new term starts early. Handover within a term carries over the Council, and confidence renewal extends terms still in effect. The app preserves the offices, election results and outgoing executive history. Royal councilors are appointed by the existing executive workflow.
- **Membros → Diretório** lists everyone with their current offices, recorded membership dates and individual journey. Older executive entries come from saved snapshots. New membership and office changes are recorded as they happen. **Membros → Expulsões** contains open ballots, the initiation action and decision history. The sitting king can expel another member directly. A presidential expulsion requires the sitting president's approval and a majority of eligible Council members. In an assembly, more than half of the votes cast must approve. Collective decisions use a 24-hour secret ballot. The member concerned is excluded from that ballot. Approved expulsions revoke membership and prevent the account from rejoining the group.
- The notification bell links eligible voters to open expulsion ballots. After a vote reaches a decision, remaining members receive the result with a link to the corresponding history entry.
- Presidential groups can use **Moções**. The sitting president can request confidence from **Moções** or follow the shortcut in **Executivo**. Any member can propose a reasoned censure of the president or a Council officeholder with two other members' support. Members vote online and in secret. A motion needs ballots from more than half of the members eligible when it opens and a simple majority to reach a decision. Physical attendance can be recorded for statistics. The notification bell links to censure motions seeking support, open ballots, and published results. A confidence win renews the term from the date the vote is decided, using the group's configured duration. A confidence loss or a successful censure removes the holder from office, and a presidential vacancy starts a replacement proposal under the existing election rules. Ties and insufficient turnout are recorded in the motion history without changing the executive.
- The president or king can appoint or dismiss an acting president or regent from **Executivo**. They can approve or reject decree proposals, publish new decree versions, and post in the model's official communications tab. Appointments to executive offices, final admission decisions, and permanent handovers follow their existing rules. The sitting leader, assembly members, and platform administrators can archive their eligible groups. Platform administrators can also reactivate groups and manage executive offices. Day-to-day permissions depend on the administrator's role in each group.
- The sitting president or king can pass the role to another current member in **Executivo**. A handover transfers the rest of the term. The outgoing officer stays a member and can then leave. The previous government is recorded in **Histórico**.
- Newly created events, RSVPs, event discussions and gossip are shared. Each member can post one anonymous gossip per group and Lisbon calendar day. Members who respond **Sim** receive an in-app reminder from 24 hours before the event. Email is sent by the scheduled reminder function when configured. If no time is entered, the reminder uses 09:00 in Lisbon as the event start. Activity stored before this migration can still be consulted in its original browser.
- Decrees and communications are shared with members. Decree proposals can be read by their author and the group's leadership. Decrees previously saved only in the browser can still be consulted there. Groups from earlier browser-only versions stay in their original browser storage.
- The constitution supplied at group creation is the initial shared version. In **Constituição**, members with existing editing rights can open a secret online amendment ballot. The proposal becomes the next version at closing if at least two thirds of the members eligible at opening voted in favour. Both the published versions and the ballot outcomes remain available. Constitution texts previously saved only in a browser can be consulted there and reused in a new proposal.
- The notification bell links eligible members to open constitution ballots and links members to the corresponding result after closing. In private presidential groups and monarchies, it links eligible members to admission votes and alerts the sitting president or king when the request is ready for a final decision. The applicant and members receive the result. In public groups and assemblies, members receive a link to the roster when someone joins directly.
- The notification bell links members to new communications and first publications of decrees. Pending proposal alerts follow the current leader and acting leader and disappear once the proposal is decided.
- In **Eleições**, members can propose a new officeholder or governance model. The proposer counts as one endorsement and a ballot needs endorsements from at least 75% of current members to open. The electorate is fixed at opening. Each eligible member can vote once. The database stores participation receipts separately from aggregate option counts and serves those counts only after the deadline. The winning option needs more than half of the votes cast. An approved result updates the group and records the outgoing government. The migration schedules tallying every minute on Supabase Cron. Opening the elections page also settles overdue elections. [Supabase Cron](https://supabase.com/docs/guides/cron)
- A group chooses a term of 1 to 12 months when created as a presidency or monarchy. Existing groups start with 12 months. The sitting leader can change the setting in **Executivo → Gestão do executivo → Configuração do grupo**. The regular election date is recalculated from the current term's start. Ballots already open keep their deadlines. Regular leadership ballots require the term date and 75% of current members to endorse them. The presidential ballot automatically includes eligible members and excludes the sitting president. The previous incumbent becomes eligible again after another member holds the presidency. A presidential vacancy can start a replacement ballot outside the regular schedule. A winning ballot starts the next term when it is tallied. Members can vote online and in secret.
- The notification bell links members to the presidential or royal term schedule from up to 30 days before the term ends. It links eligible voters to open leadership and Council ballots and members to each specific result after closing.
- The notification bell links members to the Council when its term ends. It links the newly elected president to the nomination form until the first slate is submitted.
- Members who can manage the agenda can open a poll with two to eight options for one hour to 30 days, on its own or linked to a shared event. Group members at opening each have one anonymous vote while they are still members. Counts and any simple-majority winner appear after the deadline. The bell opens the specific poll for opening and result notices.
- Avatar circles display the member's profile photo where the viewer has group access. Initials are the fallback. The profile uses the first and last names to suggest initials. Members can set up to four letters in **Iniciais do perfil**. Clearing the field restores the suggestion.
- In **Zanza de Ouro**, the current year's ballot opens automatically on December 1 in Lisbon. In an assembly every current member votes; in a presidency every current member votes and the president alone sees the tally and result until publishing; in a monarchy only councilors vote and the king alone sees the tally. The ballot closes when the electorate has voted or at 23:59 on December 31, Lisbon time. Anarchy publishes the winner on January 1. The president may publish from the close until January 31; otherwise the result appears on February 1. The 2026 monarchy edition keeps the all-member electorate already in use; councilors-only voting starts with the 2027 edition. After the councilors' ballot closes, the king may choose any current member, publish immediately, or leave it to the automatic February 1 publication of the councilors' plurality. Ties, no votes, and a winner who left the group are recorded without an award. The elected leader receives a private decision alert in the bell; publication alerts the whole group in the bell and by email.
- Group anthems accept audio or MP4. Hosted MP4 uploads use a private Storage bucket and support up to 25 MB per video. The editor keeps the 1.5 MB combined limit for inline images and audio. The project-wide Storage limit must allow the MP4 bucket size. [Supabase Storage limits](https://supabase.com/docs/guides/storage/uploads/file-limits)

### Assign a platform administrator

A Supabase project administrator grants this role. Find the existing TZ account's user UUID in **Authentication → Users** and confirm that it has a profile in `public.profiles`. In that project's **SQL Editor**, replace the placeholder with the UUID and run the statement below. Store the assignment in the database and keep personal account details out of the repository. [Supabase user management](https://supabase.com/docs/guides/auth/managing-user-data)

```sql
insert into public.platform_admins (user_id)
values ('<AUTH_USER_UUID>'::uuid)
on conflict (user_id) do nothing;
```

Refresh the app with that account to open **Administração**. The profiles view shows group member display identities and the signed-in administrator's display identity.

## Try the browser demo

- The demonstration profile is **Inês Almeida**. Open one of her groups to see its members, governance model, and officeholders.
- Register with a name, test email, date of birth, gender, nationality, and test password. **Prefiro não dizer** is a valid gender choice. Select a country or territory from the nationality list. **Sobre mim** is optional. The date you enter determines the displayed 18+ status.
- Open **O meu perfil** to edit your details or change your password. Accounts created before passwords were introduced can sign in with a blank password and set one from their profile. **Entrar como Inês** opens the built-in demo until a password is set for that profile.
- Join a public group immediately in **Descobrir** or through **Entrar com código**. Every group has one code. Members can see and copy the code or its share link in **Convites**.
- Private groups require a valid code. Private Anarchy groups admit people immediately. In private presidential groups and republics with a king, **Convites** shows requests for members to vote on. Try `CONVITE` to request entry to the private demo group **Clube dos Planos**. The threshold is 51% of current members, rounded up to a whole person. At that threshold, votes in favor move the request to the current president or king for a final decision, and votes against reject it. Applicants can follow their status in **Os meus pedidos de entrada**.
- In **Criar grupo**, choose the visibility and governance model. The founder becomes the first president in a presidential group or the first king in a republic with a king. Select **Adicionar ministério** for each ministry and open **Decretos e constituição** to add any initial laws.
- **Visão geral** displays the group's photograph, flag, and anthem. A group manager can update the media. **Clube do Pôr do Sol** has sample media to try. When the group has an election, the overview displays its current stage and links to the action available to the member.
- Open **Decretos** or **Constituição** to publish formatted text, preview it, and read previous versions. The editor supports headings, bold, italics, and lists. The current model and delegated powers determine who can publish.
- In **Eleições**, any member can propose or endorse an election. When proposing a leadership election, use **Selecionar todos** to add all eligible candidates at once. The proposal counts as its author's endorsement. Use **Perfil de demonstração** to gather support from at least 75% of current group members, then cast secret ballots as eligible members. The vote runs for the duration selected in the proposal, starting when it reaches the threshold. Managers can close voting early and close older ballots that have no deadline. Once voting ends, the aggregate result appears when the app is running or next opens. An outcome requires more than half of the votes cast, with no quorum.
- **Executivo** separates current government management from **Histórico**. Members can see the current government and the organizational charts of past governments. The president and platform administrators can edit a presidential executive. The king and platform administrators can edit a monarchy executive. Presidential ministries can report to the president or another ministry.
- **Agenda** supports creating, editing, and cancelling one-off or recurring events, with in-app notifications to members. Recurring events can repeat daily, weekly, monthly, or yearly, with an interval, optional weekly days, and an end by date, occurrence count, or never. The **Próximos** list shows only the next occurrence of each series, while **Passados** collapses each series to its most recent occurrence. A series badge opens the list of dates in the event detail. When editing or cancelling an occurrence, managers choose whether to affect that occurrence, that and following occurrences, or the whole series. Past occurrences can only be changed individually. Schedule changes replace future dates, so the form warns that future RSVPs, posts, and polls on those dates are lost. Use the **Próximos** and **Passados** filters to find events. The past list also includes cancelled events. Event links and new notifications open the specific event, where members can respond **Sim**, **Não**, or **Talvez** and see the confirmed attendees and response counts.
- Recurring series materialize normal event rows, so RSVPs, discussions, polls, and the 24-hour reminder keep working per occurrence. Series that never end are materialized 12 months ahead and extended daily at 02:15 UTC by the `tz-extend-event-series` Supabase Cron job, up to 400 occurrences per series. The month-end case skips months without the anchor day, and a yearly 29 February series only occurs in leap years.
- Each event has its own discussion where group members can publish text posts with their name and publication time. Members can edit or delete their own posts. The discussion remains available after the event is edited or cancelled.
- In **Gossip**, each member can post anonymously once per group per day in the Lisbon time zone.
- Group managers can use **Encerrar grupo** in **Visão geral** to archive their group. **Administração**, available to Inês Almeida, can archive or reactivate any group and moderate anonymous posts.

## Project structure

- `src/domain.ts` contains demonstration profiles, group and membership operations, permission checks, and versioned local persistence. `src/accounts.ts` handles shared account validation, age calculation, and the browser demo's accounts and passwords.
- `src/supabase.ts` connects to Supabase Auth, profiles, and shared group operations. `supabase/migrations/` contains the schema and permission checks for profiles, groups, membership, and admissions.
- `src/admissions.ts` handles entry requests, member votes, and the final admission decision. `src/rules.ts`, `src/governance.ts`, and `src/activity.ts` contain the operations for rules and versions, elections and officeholders, and the calendar and gossip feed.
- `src/pwa.ts` registers the service worker and coordinates updates. `src/PwaStatus.tsx` shows the offline and update notices. `build/` contains the production precache injection.
- `public/images/` contains the generated demonstration photographs. `public/icons/` contains the install icons, and `public/sw.js` is the service worker template.

The app's user-facing copy is in European Portuguese. Source identifiers, data models, and technical documentation use English. The demo profile selector simulates different members, and demo account sessions are local to the tab.

## Demo photography

The built-in image generation tool produced these four photographs. The WebP files in `public/images/` are the versions used by the app.

<details>
<summary>Generation prompts</summary>

**`hero-friends.webp`**

Natural photorealistic editorial photograph for the right half of a bright European Portuguese friends-group app dashboard. Landscape image with a clean legible composition, taken in a small Alentejo hilltop village on a sunny spring afternoon. Four real-looking adult friends aged 25–35 casually joking and walking together, some in lively blue, terracotta or mustard clothes, one with a bicycle at their side. Warm candid expressions, easy friendship, relaxed documentary photography, realistic body language. Classic whitewashed Alentejo houses with blue lower trim and simple terracotta roofs, one soft green cork oak, a glimpse of the open golden countryside through the street at left. Distinctive local details, intentionally modern and fresh color grading, warm sunshine, naturally rich blue sky, beautiful clear textures. Frame the four friends together near center without crowding frame, both the people and village stay visible when the photo is cropped a little on the left or right. No food, no restaurant, no typography, no logos, no watermarks.

**`sunset-club.webp`**

Natural photorealistic landscape editorial image for a friends group card. A group of four young adult Portuguese friends in casual colorful layers laughing together on a low stone wall near Monsaraz, seen from a pleasantly distant three-quarter angle. Golden evening light, open rolling Alentejo countryside and a few cork oaks beyond, small pale hilltop village in the distance, uncluttered composition. One small pop of tomato-red clothing to make the warm image lively. Contemporary documentary travel photography with natural colors. Compose for a short panoramic crop with the friends centrally on the horizontal strip. No tables, no food, no text, no logo.

**`off-route.webp`**

Natural photorealistic landscape editorial image for a Portuguese friends hiking group. Three adults with small bright day packs walking away along a rust-colored trail through open cork-oak woodland in Serra d’Ossa, Alentejo. In the foreground a few wildflowers and soft warm grass. Lively spring green, clear morning sunshine, fresh sky, casual friends out for a walk, contemporary editorial travel photography, no outdoor brand logos. Position the people and path in the middle horizontal band so it crops well to a short wide thumbnail. No buildings, no food, no text, no watermark.

**`star-watch.webp`**

Natural photorealistic landscape editorial image for a Portuguese friend group devoted to stargazing. Three casually dressed young adult friends seen in silhouette, outside with a compact telescope by the Alqueva reservoir at the end of blue hour. Broad horizon of the Alentejo, low hill and quiet lake, true night sky with discernible stars over a gradient from violet to cobalt. One warm amber torch in a person's hand so the friendship reads visually. Relaxed candid arrangement, natural editorial photo, sophisticated clean composition. Keep the friends and the lavender horizon near the middle horizontal band for short wide crop. No party tables, food, indoor bar, branding, or text.

</details>
