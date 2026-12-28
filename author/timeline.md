| Time | Who | What | URL |
| --- | --- | --- | --- |
| 0:00 | driver | Page "Sparks Effect" | `/` |
| 0:01 | driver | Page "Sparks Effect" | `/login` |
| 0:01 | script | Sign in | `/login` |
| 0:03 | script | Type "wrong-password-first" into textbox "Password" | `/login` |
| 0:03 | script | Click button "Sign in" | `/login` |
| 0:03 | recorder | HTTP 401: POST http://127.0.0.1:28081/api/auth/login | `/login` |
| 0:03 | script | A wrong password shows an error | `/login` |
| 0:04 | script | Type "verify-local-only-password" into textbox "Password" | `/login` |
| 0:05 | script | Click button "Sign in" | `/login` |
| 0:05 | script | Page "Sparks Effect" | `/authoring` |
| 0:05 | script | My authoring: Lines, networks and transfers | `/authoring` |
| 0:07 | script | My authoring lists two lines and one network | `/authoring` |
| 0:08 | script | Click button "Accept" | `/authoring` |
| 0:09 | script | Accepting a transfer moves the line to this author | `/authoring` |
| 0:09 | script | Page "Sparks Effect" | `/authoring/services/valley-electric` |
| 0:09 | script | A line: Edit it, and cancel a delete | `/authoring/services/valley-electric` |
| 0:12 | script | Click disclosure "More" | `/authoring/services/valley-electric` |
| 0:13 | script | Click button "Delete line" | `/authoring/services/valley-electric` |
| 0:13 | script | Delete asks before doing anything | `/authoring/services/valley-electric` |
| 0:14 | script | Click button "Keep it" | `/authoring/services/valley-electric` |
| 0:15 | script | Cancel keeps the line | `/authoring/services/valley-electric` |
| 0:16 | script | Click link "Edit" | `/authoring/services/valley-electric` |
| 0:18 | script | Type "Checked at 07:29:15" into textbox "Subtext (optional)" | `/authoring/services/valley-electric/edit` |
| 0:18 | script | Click button "Save changes" | `/authoring/services/valley-electric/edit` |
| 0:19 | script | Saving an edit reaches the database | `/authoring/services/valley-electric/edit` |
| 0:20 | script | Page "Sparks Effect" | `/admin` |
| 0:20 | script | Admin: Invite someone | `/admin` |
| 0:22 | script | Click button "+ Invite" | `/admin` |
| 0:23 | script | Type "Guest Author" into textbox "Name" | `/admin` |
| 0:23 | script | Click button "Create invite link" | `/admin` |
| 0:23 | script | Inviting someone gives a link to send them | `/admin` |
| 0:25 | script | Page "Sparks Effect" | `/admin` |
| 0:25 | script | Admin on a phone | `/admin` |
| 0:26 | script | Click button "Menu" | `/admin` |
| 0:26 | script | Sign out is in the phone menu | `/admin` |
| 0:27 | script | Press Escape on button "Menu" | `/admin` |
| 0:27 | script | The people table stays inside the phone screen | `/admin` |
| 0:28 | script | Click button "Menu" | `/admin` |
| 0:29 | script | Click button "Sign out" | `/admin` |
| 0:30 | script | Page "Sparks Effect" | `/authoring` |
| 0:30 | script | After signing out, My authoring asks to sign in again | `/login` |
| 0:31 | agent | Exploring: An agent tries what the script does not | `/login` |
| 0:33 | agent | Page "Sparks Effect" | `/login` |
| 0:33 | agent | Signing back in | `/login` |
| 0:34 | agent | Type "verify-local-only-password" into textbox "Password" | `/login` |
| 0:36 | agent | Page "Sparks Effect" | `/admin` |
| 0:38 | agent | Page "Sparks Effect" | `/login` |
| 0:38 | agent | Editing a line on a phone | `/login` |
| 0:38 | agent | Page "Sparks Effect" | `/authoring` |
| 0:40 | agent | Page "Sparks Effect" | `/authoring/services/valley-electric/edit` |
| 0:42 | agent | Page "Sparks Effect" | `/authoring/scenarios/new` |
| 0:44 | agent | Page "Sparks Effect" | `/account` |
| 0:45 | agent | Page "Sparks Effect" | `/login` |
| 0:46 | agent | Page "Sparks Effect" | `/login` |
| 0:46 | agent | Type "verify@example.test" into textbox "Email" | `/login` |
| 0:47 | agent | Type "verify-local-only-password" into textbox "Password" | `/login` |
| 0:47 | agent | Press Enter on textbox "Password" | `/login` |
| 0:49 | agent | Page "Sparks Effect" | `/admin` |
| 0:50 | agent | Click tab "Published" | `/admin` |
| 0:52 | agent | Page "Sparks Effect" | `/admin` |
| 0:52 | agent | Page "Sparks Effect" | `/authoring` |
| 0:54 | agent | Page "Sparks Effect" | `/authoring/services/valley-electric/edit` |
| 0:55 | agent | Page "Sparks Effect" | `/authoring/scenarios/new` |
| 0:57 | agent | Page "Sparks Effect" | `/account` |
| 0:59 | agent | author: works | `/account` |
