# Calendar import

[简体中文](README.md)

Bring .ics files exported from Google Calendar, Apple Calendar, Outlook and the like into NextTodo in one go: events come with their repeats and reminders, to see in NextTodo's calendar and be reminded of on time.

## How to use

- Once installed, a Calendar import page is added. Tap "Choose an .ics file" and pick the file exported from the other calendar (in Google Calendar under Settings → Import & export → Export, in Apple Calendar under File → Export).
- First comes a preview: how many will come in, events and to-dos; those imported before are skipped; those repeating in a way that can't be copied are listed by title, and only their next time comes.
- Import as:
  - **Events** (the default): into "Calendar: <its name>", a folder the plugin makes, shown in the calendar, its widget and reminders, not in Next or the folder tree; they can be changed and deleted. Events aren't to-dos: in Next they would bury what there is to do.
  - **Tasks**: into the folder chosen (the top level unless one is), as tasks you add yourself, in Next.
  - To-dos (Apple Reminders, Thunderbird's tasks) always come in as tasks, into the folder chosen.
- By default only those from today on come in, with repeating ones not ended; with "Import earlier ones too", the earlier ones come in as well, marked done.
- Once done it says "Imported N", with Undo, which deletes what the import made; the change log can undo that too. NextTodo takes at most 1000 changes at once: more come in in batches. If one fails, those imported stay; tap Import again to bring in the rest.
- Importing the same file again skips those imported before and still there, leaving changes made to them alone; those deleted come in again.
- Under "Calendars imported" are the calendars the plugin made, to delete whole; the change log undoes it.

### What becomes what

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

This is an official [NextTodo](https://github.com/JunieXD/NextTodo) plugin, written from the [plugin template](https://github.com/JunieXD/nexttodo-plugin-template).
