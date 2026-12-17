---
order: 7
---
# When a step fails

Sometimes a step cannot be built. The part does not disappear: the app keeps the last model that did build, and shows it. The step that failed is marked in the Features list, with a note.

**What you will see**

- The message *Rebuild failed. The last valid model is shown.*
- The failed step in the Features list, marked *Failed*, with the reason and, where the app can tell, a likely cause.
- The steps below it marked *Blocked*. They wait for the failed step.

**What to do**

1. Read the note on the failed step. A common cause is a radius that is too big for the edges it rounds. Another is a profile that is not a closed region.
2. Double-click the failed step. Change the size or the picks, then press OK.
3. If you no longer need the step, right-click it and choose **Suppress** to switch it off, or **Delete** to remove it.
4. If you are stuck, undo the last change with Ctrl+Z (Cmd+Z).

**Exporting while a step is failed**

Export offers **Export last good shape**. It writes the model that did build, which is the part as it was before the failed step. Check it before you print it.

**Other messages**

- *Conflict: the dimensions contradict each other*: a sketch has sizes that cannot all be true. Change one of them. See Constraints.
- *Undo is not available while a feature dialog is open*: press OK or Cancel first.
- *Files cannot be kept in this browser*: an import needs browser storage. Private browsing, or storage turned off, stops it. Use a normal window of this browser.

If an explanation is unclear, ask the assistant and paste the message in. It cannot see your part, so give it the sizes you used.
