# Assessments and program assigning, scoped to assigned clients

Real app on the dev clone, captured by `scripts/capture-assigned-client-scope.mjs`.
Marcus is a seeded teammate with the Coach preset and 5 assigned clients; Darren is the owner.

| Shot | What it shows |
|---|---|
| 01-coach-assessments-list.png | Marcus sees 1 of the 3 client assessments (his client's) and the shared template |
| 02-coach-assessment-picker.png | "Assign to athletes" lists only his 5 clients |
| 03-coach-program-assign.png | The program "Assign" picker lists only his 5 clients; 1 of the 2 clients on the program is his |
| 04-coach-other-clients-assessment.png | Opening another client's assessment answers not found |
| 07-coach-week-panel.png | The program's "Client week access" panel lists only his client (it used to list the other as "Unknown Client", with working controls) |
| 05-owner-assessment-picker.png | The owner still sees all 57 clients |
| 06-owner-program-assign.png | The owner still sees all 57, with both clients on the program marked Assigned |

Light theme only: the admin area has no working dark mode.
The dev clone had no assessment template, so the script creates one as the owner through the
real route before capturing and deletes it afterwards.
