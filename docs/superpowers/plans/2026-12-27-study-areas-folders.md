# Study: your own body areas, folders, and sorting on upload

**Asked for (owner, 27 Dec 2026):** an easier upload that makes a good folder structure by itself, a way to group what is
already there by similar topics and rearrange it, and body areas of his own beside the 8 fixed ones. He said "just dive
in", so the choices below are mine and are open to change.

Branch `study-areas-folders` from main@c80b568f. Not merged or pushed without his yes.

## What gets built

|                          | What he sees                                                                                                                                                                                                                    | How                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Own areas**         | "Add an area" on the Study page and on a course. He types a name; the price is in the box; Study then finds what he already has about it. An own area can be deleted.                                                           | `study_areas` per business. Its code (`own-…`) goes in the same `body_areas` columns as the 8. Haiku tags what is already read, in the route, before anything is saved: all or nothing. New files are tagged with it when they are read (`functions/`). |
| **B. Folders**           | The course list is grouped in folders. "Organize" opens a page: drag a course to a folder or use its "Move to…", name folders, add one. "Suggest folders for me" fills it in. Nothing changes before "Save". Undo after saving. | `study_folders`, `study_courses.folder_id`, one RPC that saves the whole arrangement in one transaction.                                                                                                                                                |
| **C. Files in a course** | "Sort files into modules" on the Files tab: the same page, for the files of one course.                                                                                                                                         | One RPC for modules. Files that are in a lesson stay where they are.                                                                                                                                                                                    |
| **D. Upload**            | Several loose files dropped at once: "Suggest courses for these". Each file gets a course, one he has or a new one, and he can change any of them before Upload.                                                                | The file names go to Haiku. Existing courses are targets too.                                                                                                                                                                                           |

## Decisions

- **A folder holds whole courses. A file never moves to another course.** Answers name the course a point is from,
  "I'm allowed to keep a copy" is ticked per course, and the storage path of a file has its course in it.
- **Folders are shown by name**, so they have no position of their own. Modules keep theirs: they are studied in order.
- **The AI only suggests.** It never moves anything. What it answers is held to: every item at most once, unknown numbers
  dropped, what it left out stays without a group.
- **`Updated` must not move when a course is put in a folder.** `study_courses` has a set_updated_at trigger, and the date
  orders the list. The trigger gets a WHEN that leaves folder changes out (round 4 lost this date once already).
- **At most 12 own areas**, so that suggesting topics (one call an area) stays inside the route's 300 s.
- **An arrangement is saved only over what the page showed.** The page sends what it started from (`was`), and the function
  compares it with the database under its lock. Otherwise an old tab, or Undo, would delete a folder that was made after it.
- **Two new courses of one name can't be uploaded**, nor a new one called as a course he has: each would be made anew.
- **An area's code never changes.** A deleted area leaves courses, passages and topics. Questions keep the code and show
  "An area you removed", as a deleted course does.
- **No rename for areas:** delete and add costs under a cent. Add one when he misses it.
- Prices: areas show the cost box. Suggesting an arrangement starts at once with its price on the page, like Ask.

## Order

1. Migration 00312 (areas) + 00313 (folders); apply to the dev clone; drift check.
2. Area list as data (`listStudyAreas`), passed to every reader that used the constant.
3. Tagging one area over the read passages; the areas route; the functions side reads own areas.
4. Add / delete an area in the pages.
5. `organize.ts` (prompt, checks), DAL, routes.
6. The organize page (courses, files), folders in the course list.
7. Sorting on upload.
8. Affected tests, tsc, selects, one whole-branch review, annotated shots from the real app, journal.
