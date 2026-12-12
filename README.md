# MISKE MADEENA 2026 — KHADAM Integrated Project

This package consolidates the source code and the database details supplied in the chat. It is an **integration build for deployment testing**, not a claim that a live Supabase deployment has been completed or tested. Do not overwrite the currently working folder until you have tested this copy.

## Included

- `index.html` — login page and client script loading.
- `style.css` — dark blue/black responsive design with the KHADAM label.
- `app.js` — Admin, Team Leader and Judge portals; teams, team leaders, participants, competitions, judge assignment, marks entry, results, leaderboard, posters, certificates, attendance, reports and settings.
- `config.js` — Supabase URL and the browser publishable key supplied in the chat. A publishable key is intended for browser use; never add a `service_role` key to this file.
- `supabase/migrations/202612120001_integrated_features.sql` — additive database migration for phone numbers, result QR tokens, configurable marks maximums, result calculation, safe QR result lookup, poster templates and storage, and the team-points read restriction.
- `supabase/functions/` — create/manage Judge and Team Leader Edge Functions.
- `deploy-functions.ps1` — Windows PowerShell deploy helper.

## Critical order before testing

1. **Back up the current Supabase project and current source folder.** Keep the present working app unchanged until this package has passed tests.
2. Open the SQL Editor in the Supabase project `uopxdpixukihvuwponby` and run the migration file `supabase/migrations/202612120001_integrated_features.sql` as a database owner/admin.
3. Confirm the `profiles.phone`, `participants.public_qr_token`, `poster_templates` table and `poster-templates` private bucket exist after the migration.
4. Deploy the four functions in `supabase/functions/`:
   - `create-judge`
   - `manage-judge`
   - `create-team-leader`
   - `manage-team-leader`
5. For a hosted site, configure the Edge Function secret `APP_ALLOWED_ORIGINS` with the exact website origin, for example `https://your-site.netlify.app`. Do not use `*` for authenticated functions. The functions also allow the local Live Server origins shown in their code.
6. Add the hosted site URL to Supabase Authentication URL Configuration (Site URL / Redirect URLs as appropriate).
7. Copy `index.html`, `app.js`, `style.css`, and `config.js` to your static host. Open locally only through VS Code Live Server, not `file:///`.
8. Test with a non-production judge and team leader account before using the system for real participant data.

### Deploy from Windows PowerShell

Run the included `deploy-functions.ps1` from the project folder after Supabase CLI is installed and the project is linked. If the CLI command is named `supabase.cmd` on your computer, the script tries that command as well.

## Important behaviour and decisions in this build

- Judges log in through the same site URL using separate email/password accounts.
- Admin assigns competitions in Judge Management. A judge sees only competitions assigned to their `auth.uid()`.
- Judges can save a draft or submit marks. Submitted marks are locked for judges; the admin can correct marks in Marks Management.
- Marks are validated against each competition's `max_marks`, replacing the old global 0–100 database check.
- Results are calculated as the **sum of submitted marks from every judge assigned to that competition**. Calculation is blocked until every approved registration has a submitted mark from every assigned judge. Recalculation resets the affected results to Pending approval.
- Team Leader registrations remain Pending until the admin approves/rejects the participant. The database registration-limit and deadline triggers remain active.
- QR codes contain an opaque UUID token, not the participant ID. The QR lookup only returns approved results and does not expose phone numbers, photo paths or class/group data.
- `team_points` read access is restricted to admins so judges cannot read the leaderboard. The Team Leader portal in this build is registration-focused.
- Judge accounts with existing mark history are deactivated rather than physically deleted, to preserve the mark foreign-key audit trail.
- Team Leader account deletion clears `participants.created_by` / `attendance.marked_by` references first so historical participant data is preserved.

## Still requires organiser-provided assets or external credentials

- The 20 official poster templates were not present in the files supplied in chat. Upload those official images through Poster Generator after deployment; the poster module only uses templates uploaded there.
- Fully automatic WhatsApp result notifications require a Meta WhatsApp Business API setup, phone-number verification and secret credentials. This package does not send automatic WhatsApp notifications.
- The public website is not hosted by this ZIP. Deploy it to Netlify or another static host and update `APP_ALLOWED_ORIGINS` / Supabase Auth URL configuration.
- Stage labels A–J need the organiser's precise assignment rule (for example, whether each letter is a judging station, round or participant slot). The current database supplied in chat has no stage-code column, so this build does not silently invent that mapping.

## Data and security cautions

- Keep `SUPABASE_SERVICE_ROLE_KEY` only in Supabase Edge Function secrets. Never paste it into `config.js`, `app.js`, HTML, CSS or a public repository.
- The private `participant-photos` bucket and its existing policies are retained. The migration creates a separate private `poster-templates` bucket.
- The new QR RPC is intentionally limited to approved results. Treat QR tokens as public links and avoid printing other personal details on posters.
- The current source code uses the schema and policy names shared in the chat. Any difference in the live database should be fixed before rollout.

## First test checklist

1. Admin login and logout.
2. Create a test team.
3. Create a test Team Leader, then log in as that Team Leader and register one test participant.
4. Approve the test participant and registrations from Admin Participant Management.
5. Create a test Judge, assign one active competition, then log in as that Judge.
6. Enter draft marks, edit the draft, submit marks and confirm submitted marks lock for the judge.
7. Repeat with every judge assigned to that competition.
8. Calculate results, approve them, and scan the participant QR token.
9. Confirm a Judge cannot access Admin Results or Team Leaderboard.
10. Confirm a Team Leader can only see their own team's registrations.

The current package is intentionally not a one-click production deployment: database migrations and Edge Function deployment must be run in your Supabase account, and the deployment must be tested against the live project.
