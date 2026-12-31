# Constant Contact Lists: a sample MissionFlow plugin

Keeps one Constant Contact list per Initiative in step with the people who
belong to it, and ticks MissionFlow's **Do Not Contact** box when Constant Contact
has stopped reaching someone. The plugin adds one object, **Sync filters**, where an
administrator says who and what is copied, and no fields. It works with the
built-in **People**, **Initiatives**, and **Participation**, and the built-in
**Do Not Contact** box on a person.

| Part | Where | What it does |
| --- | --- | --- |
| Connection | `mission-flow-plugin.json` | One API key for `api.cc.email`. Every call goes through the connection, so the key never sits in the plugin's code |
| Logic | `logic/sync.ts`, `logic/cc.ts` | Once a day: for each Initiative, find or make its list, add members who are missing, take off anyone marked **Do Not Contact** or who left, and tick the box for anyone Constant Contact unsubscribed or deleted |
| Filters | `objects/syncFilter.json`, `logic/filters.ts` | **Sync filters**: conditions on People and on Initiatives, with the comparisons a view uses. Nothing is copied until there is at least one of each |
| Screen | `logic/overview.ts` | **Constant Contact lists**: what the last run did, one row per Initiative, with people taken off for **Do Not Contact** counted apart from people taken off for leaving |
| Tests | `tests/` | Use the plugin in a real MissionFlow, as staff would. See [its README](tests/README.md) |

`mission-flow-plugin.json` ties them together. It asks to read Initiatives,
Participation, and people, and to write one field on a person.

## Setting it up

1. Publish this folder as its own git repository, tag it `v1.0.0`, and install
   it in **Setup › Plugins** by the repository's address. Turn the plugin on.
2. On the plugin's row, open **Connections** and save Constant Contact's API
   key. Saving the key asks Constant Contact whose account it belongs to, and
   the screen shows that account's name, so you can see you're pointed at the
   right place.
3. Add at least one People filter and one Initiative filter under
   **Sync filters**. See [Choosing who and what is copied](#choosing-who-and-what-is-copied).
4. Run the job now under **Setup › Scheduled jobs**, or wait for the daily run.
   An administrator sets when it runs there too: **Schedule** changes the
   interval and start time, which begin as daily at 02:00.

Until the key is saved, and the filters are set and make sense, the job makes
no calls at all. It writes a line in the plugin's log for each missing piece,
such as `Constant Contact is not set up, so nothing was synced` or
`No People filter is set, so nothing was synced`. The screen warns instead of
showing zeroes.

## Choosing who and what is copied

Each **Sync filter** record is one condition:

| Box | What goes in it |
| --- | --- |
| Applies to | **People** narrows who is copied. **Initiatives** narrows which Initiatives get a list |
| Field | The field's label or API name, as on the record, such as `Email`, or `Type` for a person's type |
| Operator | The same comparisons a view's filters use: Equals, Contains, Is not blank, Is in the last … days, and the rest |
| Value | What to compare with. For a picklist, its label, such as `Volunteer`. For a checkbox, `true` or `false`. For Includes, values separated by commas. For the last or next … days, a number. Blank where the operator needs none |

Conditions on the same thing all have to match. For example, to copy
volunteers with an email, to every Initiative that isn't cancelled:

| Applies to | Field | Operator | Value |
| --- | --- | --- | --- |
| People | Type | Equals | Volunteer |
| People | Email | Is not blank | |
| Initiatives | Status | Not equal to | Cancelled |

To copy everyone, give People a condition everyone meets, such as
**Email Is not blank**.

- Only Initiatives the Initiative filters pick get a list. Lists of other
  Initiatives are left as they are.
- A person is a member of an Initiative only if they are on it and match the
  People filters. Anyone else on its list who is in MissionFlow is taken off:
  people who left are counted as **Off for leaving**, and people outside the
  People filters as **Off for the People filter**, so a filter that takes off
  more people than you meant is easy to spot.
- If any filter can't be used, such as one naming a field that isn't there or
  comparing a field that isn't a date with today, the job copies nothing and
  says which filter, rather than copying with the rest.

## What the job does, one Initiative at a time

- The list is named after the Initiative and made the first time it is needed.
  Nothing is stored in MissionFlow about Constant Contact, so a renamed Initiative
  means a second list under the new name.
- Members are the people whose Participation puts them on the Initiative. A
  person who declined isn't a member. A member with no email is skipped and
  counted, and the screen shows how many.
- Members who aren't on the list are added. Constant Contact creates the contact
  when it has never heard of that email address.
- Anyone marked **Do Not Contact** is taken off the list, as is anyone on the
  list who is no longer a member of that Initiative. Contacts that match nobody
  in MissionFlow are left alone, so a list can hold people you added by hand.
  The screen counts the two reasons apart, so a surprising number of people
  leaving is easy to spot before it happens again.
- Anyone on the list whose Constant Contact status is unsubscribed or deleted
  gets **Do Not Contact** ticked in MissionFlow.

Each run writes a line per Initiative to the plugin's log, with the counts, and
a line for anything that didn't finish. The screen repeats the trouble under
"Something needs a look".

## What it doesn't do

- It never unticks **Do Not Contact**. To bring someone back, resubscribe them
  in Constant Contact, then untick the box in MissionFlow. The plugin doesn't
  resubscribe for you: Constant Contact's resubscribe sends that person a
  confirmation email, which is a decision for a person to make.
- It sends no emails, and changes nothing in Constant Contact beyond list
  membership and the contacts it creates.
- People added this run are checked on the next one. Someone who unsubscribed
  in Constant Contact before joining an Initiative keeps their box unticked
  until the next run.
- It checks the first 500 contacts on a list. A bigger list gets a note saying
  how many were missed.

## Limits worth knowing

| Limit | Where it comes from | What the plugin does |
| --- | --- | --- |
| A scheduled run has 30 seconds | MissionFlow | One list query per Initiative, instead of one call per person |
| 200 records per page | MissionFlow | Reads every page of Initiatives, people, and Participation |
| 500 contacts per call | Constant Contact | Imports and removes in batches of 500, and reads one page of 500 per list |
| Bulk changes finish after the call | Constant Contact | Checks each activity three times, then reports its state rather than waiting |

## Publishing this folder

Plugins are separate git repositories, installed by address and version tag.
From this folder:

```sh
git init
git add -A
git commit -m "Constant Contact Lists: one list per Initiative, Do Not Contact from status"
git remote add origin https://github.com/<your-org>/<your-repo>.git
git push -u origin main
git tag v1.0.0
git push origin v1.0.0
```

MissionFlow compiles the plugin's code when it checks out a release, so a tag
that doesn't build can't be installed. To add the plugin to this repository's
**Examples** instead, add it as a submodule under `examples/plugins/`, as the
other samples are. See the
[plugins documentation](https://github.com/clutchlabsapp/mission-flow/blob/main/docs/admin/plugins.md)
for every manifest key, the logic kit, and the limits.
