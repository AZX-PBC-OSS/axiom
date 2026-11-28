# branching-form

**A follow-up section and page that exist only when the earlier answer asks for them.**

`f_follow_up` is a `record` container with `visibleWhen: f_follow_up_requested == true`; its two
members carry the same `requiredWhen` condition and are excluded from the submission while hidden by
the document's `onHide: "exclude"`. The layout places the members inside a `hideWhenEmpty` section,
and a separate instruction-only wizard step declares `visibleWhen` so the follow-up page appears with
the branch. `vector.json` has the switch off; `shown.vector.json` has it on with both answers. The
report shows the difference: the hidden report omits the branch from `access` and reports
`r_f_follow_up_visible: FAIL`, while the shown report names the section, the contact and the notes
`read_only` and reports the visible and required rules `PASS`. The page itself is presentation-only
chrome; the data branch is what the report records.

```sh
node ../../../../packages/compiler/dist/cli.js compile schema.json \
  --producer-version none --out artifact.json
```
