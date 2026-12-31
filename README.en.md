# Calendar import

[简体中文](README.md)

Bring other calendars, and those on your phone, into NextTodo: those subscribed to are kept up to date, events added, moved and called off alike, and exported .ics files come in in one go. See the events in NextTodo's calendar and be reminded of them on time.

## How to use

Once installed, a Calendar import page is added.

### Subscribing

- Tap "Subscribe to a calendar". There are three ways:
  - **Calendars on this phone** (in the Android and iPhone apps): what is in the system's calendar, that of the accounts signed in to there too. The system asks the first time whether they may be read; then pick which. This phone does the updating, and the events show on your other devices all the same; on a new phone, or with the app installed again, open the calendar subscribed to and choose "Use a calendar on this phone" for it to go on; what NextTodo wrote into the system's calendar itself isn't read back. HarmonyOS lets an app read no other app's calendars, so this isn't there.
  - **Calendar link**: starting with `https://` or `webcal://`, mostly ending in `.ics`. In Google Calendar's settings on the web, pick the calendar and copy "Secret address in iCal format"; in Outlook on the web, publish the calendar under Settings → Calendar → Shared calendars and copy the ICS link. Where a link asks for a user name and password, they are typed once you tap "Subscribe".
  - **Sign in with an account** (CalDAV): iCloud, WeCom, DingTalk, Feishu, QQ Mail, NetEase Mail and business mail, Alibaba Mail, and others such as Nextcloud, Synology and Fastmail. Where the user name and password come from is explained once you pick one; most want a password made for apps. Where an account has several calendars, pick which.
- Events go into "Calendar: <its name>", shown in the calendar, its widget and reminders, not in Next or the folder tree; they are as the calendar has them and can't be changed in NextTodo. The colour is the calendar's.
- Open a calendar subscribed to for its own settings:
  - **In Next too** (off by default): what is in it is a task as well, to tick off, and overdue once over and not ticked. Ticked off or deleted, it stays so; a title, description or time changed here goes back to what the calendar has. Turned off again, what is in it is events alone: those ticked off ahead of time are to do again and those over and not ticked are done, which it asks about first where there are any.
  - **Reminders**: those the events come with. Off by default for a phone's own calendars, which the phone reminds of itself; on, NextTodo does too, on computers as well.
- Those of the last 30 days and the year ahead are listed; each time of a repeating one is an event of its own, up to 60 days ahead, with those deleted or changed on their own as the calendar has them. Not those called off, nor those you declined. Once over, they are marked done by themselves (but for those in Next too). Where how one repeats can't be read (hourly, say), only its first time is listed, and the calendar's page says which; a calendar with more than 5000 events can't be subscribed to.
- Times are by the zone of the device that updates them. A device taken to another zone puts them on the clock there after a day, or at once with "Sync now".
- A device with NextTodo open (for a phone's own calendars, that phone) updates them every 30 minutes, and as you come back to NextTodo; open a calendar subscribed to and tap "Sync now" to do it at once.
- A password is kept only on the device it was typed on, which does the updating; the events show on the others all the same, and with the password typed there too, either can update them. It is sent only to the server entered and the hosts under it (with iCloud, its others too); where the server points to another site, it says so and stops. A link without a password every device can update.
- Subscribing doesn't work on the web used without a server.

### Importing files

- Tap "Choose an .ics file" and pick the file exported from the other calendar (in Google Calendar under Settings → Import & export → Export, in Apple Calendar under File → Export).
- First comes a preview: how many will come in, events and to-dos; those imported before are skipped; those repeating in a way that can't be copied are listed by title, and only their next time comes.
- Import as:
  - **Events** (the default): into "Calendar: <its name>", a folder the plugin makes, shown in the calendar, its widget and reminders, not in Next or the folder tree; they can be changed and deleted. Events aren't to-dos: in Next they would bury what there is to do.
  - **Tasks**: into the folder chosen (the top level unless one is), as tasks you add yourself, in Next.
  - To-dos (Apple Reminders, Thunderbird's tasks) always come in as tasks, into the folder chosen.
- By default only those from today on come in, with repeating ones not ended; with "Import earlier ones too", the earlier ones come in as well, marked done.
- Once done it says "Imported N", with Undo, which deletes what the import made; the change log can undo that too. NextTodo takes at most 1000 changes at once: more come in in batches. If one fails, those imported stay; tap Import again to bring in the rest.
- Importing the same file again skips those imported before and still there, leaving changes made to them alone; those deleted come in again.
- Under "Calendars imported" are the calendars made by importing, to delete whole; the change log undoes it. Imported as events, they are marked done once over, repeating ones going on to their next time.

### What becomes what

When a file is imported (subscribed to, only repeats differ, see above):

| In the .ics | In NextTodo |
|---|---|
| `SUMMARY` | The title, "(No title)" for none |
| `LOCATION`, `DESCRIPTION` | The description: the place on the first line, the notes below; Google's HTML notes as text |
| All-day | Due that day; several days, a span from the first to the last |
| At a time | A span from start to end; due at that moment without an end. Times in a zone are this device's, those without one as written |
| `VALARM` | Reminders, at most 3: so long before, all-day ones on a day before at a time; where there is a start, by it if they ring before it, else by the due. Ringing after the end: at that time for one not repeating, left out for one repeating; left out too more than 30 days ahead. None without |
| `RRULE` | Daily, on days of the week, on days of the month (the last one too), yearly on the day, every so many, copied; `UNTIL` and `COUNT` become the day it repeats to. The 29th to 31st come on the last day of months without them, where the other calendar skips them. Others (the second Tuesday of a month, hourly), and those whose time of day changes on this device's clock (another zone with a summer time of its own), only their next time; those that can't be read and have begun are skipped |
| `EXDATE`, a time changed on its own | Can't be copied: it repeats as the rest, and the preview says so |
| `VTODO` | A task: `DUE` its due, done ones as "Import earlier ones too" says |

## Permissions

- Read (`read`): reads folders and tasks, to choose a folder and skip those imported before that are still there.
- Write (`write`): puts to-dos, and events imported as tasks, into the folder chosen; Undo deletes what the import made.
- Read the system's calendars (`calendar`): of those on your phone, the ones picked to subscribe to, reading only.
- Connect to any site (`network`): reads the calendars subscribed to, which may be anywhere. It connects to those alone, and sends the user name and password to that calendar's server only.

This is an official [NextTodo](https://github.com/JunieXD/NextTodo) plugin, written from the [plugin template](https://github.com/JunieXD/nexttodo-plugin-template).
