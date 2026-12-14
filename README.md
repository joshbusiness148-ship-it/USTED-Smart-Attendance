# USTED Smart Attendance — Complete Source Package

A QR-code-only web attendance system for USTED classes. Students use their normal phone camera to scan a lecturer-created QR code, then enter their name and index number. There is no facial recognition, face capture, biometric database, or special camera hardware.

## What is included
- Student attendance page (`index.html`)
- Administrator login and dashboard (`admin.html`)
- Responsive cream, brown and orange interface (`styles.css`)
- Supabase configuration file (`config.js`)
- Student check-in logic (`app.js`)
- Admin dashboard, session creation, QR generation, session list, attendance register and CSV export (`admin.js`)
- Complete Supabase database schema, access policies and database functions (`supabase_setup.sql`)
- This deployment guide

## Important: what "complete" means
The ZIP contains the complete application source code and database setup needed to deploy the project. A new project cannot connect to your private database until you create a Supabase project and put its project URL and public anon key into `config.js`. You must also create the first administrator account. Those are account-specific setup steps; no developer can pre-fill your private credentials without access to your account.

No paid service is required for the basic version. Supabase and Netlify have free plans with limits and terms that can change. The app uses internet-hosted JavaScript libraries from CDNs.

## 1. Create and configure Supabase
1. Create a project at https://supabase.com/.
2. In Supabase, open **Project Settings → API** (or **API Keys**).
3. Copy the **Project URL** and the **anon/public key**.
4. Open `config.js` in a text editor.
5. Replace the two placeholder values:
   - `YOUR_SUPABASE_PROJECT_URL`
   - `YOUR_SUPABASE_ANON_PUBLIC_KEY`
6. Save `config.js`.

**Never put the Supabase `service_role` key in this website.** Only the anon/public key belongs in browser code.

## 2. Create the database
1. Open Supabase **SQL Editor**.
2. Open `supabase_setup.sql` from this ZIP.
3. Copy the entire file into the SQL Editor and run it.
4. Confirm the tables and functions were created.

## 3. Create the administrator account
1. In Supabase, open **Authentication → Users**.
2. Add a user with the administrator's email and a password.
3. Copy that user's UUID.
4. In SQL Editor, run this statement after replacing the placeholder with the real UUID:

```sql
insert into public.profiles (id, role)
values ('PASTE-ADMIN-USER-UUID-HERE', 'admin')
on conflict (id) do update set role = 'admin';
```

5. Open your deployed site and visit `/admin.html`.
6. Sign in with the administrator email and password.

## 4. Deploy through GitHub and Netlify
1. Extract this ZIP on your computer.
2. Create a GitHub repository.
3. Upload the *contents* of this folder to the repository root (not the ZIP file itself).
4. In Netlify, select **Add new site → Import an existing project**.
5. Connect the GitHub repository.
6. Set the publish directory to `.` and leave the build command blank.
7. Deploy.

Netlify provides HTTPS, which is important for secure browser features and clipboard access.

## 5. How to take attendance
1. Administrator visits `/admin.html` and signs in.
2. Administrator creates a session by entering the class/programme name, lecturer name, optional topic, date and duration.
3. The system creates a unique QR code for that session.
4. Display the QR code in the lecture room or download it.
5. Students scan it with their normal phone camera.
6. The attendance page opens with the session details.
7. Students enter their full name and index number and submit.
8. The administrator can view the session register and export it as CSV.
9. The administrator closes the session when attendance is over.

## Attendance identity and limitations
- The first successful submission for an index number registers the name associated with it.
- Later submissions using that index number must use the same name.
- This is a basic consistency check, **not strong identity proof**. A person who knows another student's details may impersonate them.
- QR codes are bearer links: a student can share a QR image or link. A QR scan alone does not prove physical presence in the room.
- Sessions expire automatically based on the duration selected when created and can also be closed manually.
- Do not use this MVP as a high-assurance or official examination attendance system without institutional approval, stronger student authentication, rate limiting, and an independent security review.
- Provide students with appropriate notice about the information collected and restrict access to attendance records.

## Project files
| File | Purpose |
|---|---|
| `index.html` | Student check-in page |
| `admin.html` | Administrator login and dashboard |
| `styles.css` | Responsive visual design |
| `config.js` | Supabase project URL and anon key |
| `app.js` | Student session lookup and attendance submission |
| `admin.js` | Admin login, sessions, QR code, records and CSV export |
| `supabase_setup.sql` | Database tables, RLS policies and RPC functions |

## Troubleshooting
- **Setup required message:** `config.js` still contains placeholder credentials or has a typo.
- **Admin login fails:** confirm the user exists in Supabase Authentication and that the matching `profiles` row has role `admin`.
- **Students see invalid/expired QR:** check that the session remains open and its expiry time has not passed.
- **QR code will not scan:** increase display size/brightness or download and display the QR image clearly.
- **No attendance appears:** check Supabase project URL/key, SQL setup, browser internet access and Supabase logs.
