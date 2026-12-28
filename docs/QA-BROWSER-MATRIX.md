# Device and browser checklist (RT-08)

For a person with real devices. The automated browser tests run in Chromium only, so **nothing below has been verified on a phone, Safari or Firefox**.

Site: https://offline-course-library.vercel.app

## Before you start

- Use a browser profile with no data you care about. Use made-up names only. Do not add real learner data.
- Get two test files from the repository: `examples/sample-course.md` and `test/fixtures/package/golden.olib.zip`.
- Write down, for each device: model, operating system version, browser version, date.
- Mark each step **P** (pass), **F** (fail) or **N** (not possible). For every F, write what you saw.

## Devices

| Key | Device and browser |
| --- | --- |
| A | Android phone, Chrome |
| B | iPhone, Safari |
| C | iPhone, installed to the Home Screen |
| D | Windows computer, Edge |
| E | Computer, Firefox |
| F | Mac, Safari (if available) |

## A. Always (works on the current site)

| # | Step | Expected | A | B | C | D | E | F |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Open the site while online | The Library screen appears, nothing scrolls sideways | | | | | | |
| 2 | Import the sample course and open it | The lessons can be read | | | | | | |
| 3 | Take a module recap test | A score is shown | | | | | | |
| 4 | Close the browser fully, then open the site again | The course and score are still there | | | | | | |
| 5 | Turn on flight mode, close the browser, open the site | The app and course open and a recap can be taken | | | | | | |
| 6 | Still offline: open `…/#packages` and choose the package file | It is checked and can be saved with "Save to this device" | | | | | | |
| 7 | Add the site to the Home Screen or install it, then open it from there | It opens. Note whether the course from step 2 is there (on iPhone it may not be) | | | | | | |
| 8 | On the Backup screen choose "Back up everything" | A file is saved and you can find it | | | | | | |
| 9 | In a fresh browser profile, restore that file | The course and score come back | | | | | | |
| 10 | Start restoring: pick a file, wait 5 seconds before confirming | The picked file is still shown | | | | | | |
| 11 | Press "Ask the browser to keep this data" | A clear yes or no answer is shown | | | | | | |
| 12 | Use a private or incognito window | The app works, or says plainly that it cannot save | | | | | | |
| 13 | Set text size to the largest, and dark mode | Text stays readable and buttons stay usable | | | | | | |

## B. Study history (only after RT-03b and RT-03c are released)

| # | Step | Expected | A | B | C | D | E | F |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 14 | Take a recap test, then open the Backup screen | "Study history" lists the profile with a count | | | | | | |
| 15 | Back up, clear the site data, restore the file | The count comes back | | | | | | |
| 16 | "Delete study history", then "Keep it" | Nothing changes | | | | | | |
| 17 | "Delete study history", then "Yes, delete" | The history is gone; scores remain | | | | | | |

## C. Once, a few days later (B and C matter most)

| # | Step | Expected | A | B | C | D | E | F |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 18 | Leave the site unused for 8 days or more, then open it | Courses and scores are still there. If they are gone, record it: some browsers clear unused site data | | | | | | |

## What to send back

The filled tables, the device details, and for each F a screenshot with no personal information in it. A failure in steps 4, 5, 9 or 18 (lost or unreachable data) is urgent.
