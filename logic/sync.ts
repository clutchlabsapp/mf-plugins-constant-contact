import { connections, records, store } from "mission-flow"
import { type Filters, loadFilters } from "./filters"
import {
  accountSummary,
  createList,
  findList,
  importContacts,
  listMembers,
  removeFromList,
  waitActivity,
} from "./cc"

// A contact has stopped taking emails when its email permission is
// "unsubscribed", or when the contact was deleted, which Constant Contact
// shows with a `deleted_at` date. There is no `status` on the email address.
function optedOut(contact: Contact) {
  return Boolean(contact.deleted_at) || (contact.email_address && contact.email_address.permission_to_send) === "unsubscribed"
}

type Person = {
  id: string
  data: { email?: string; firstName?: string; lastName?: string; doNotContact?: boolean }
}
type Contact = {
  contact_id: string
  deleted_at?: string
  email_address?: { address?: string; permission_to_send?: string }
}
type Entry = {
  name: string
  listId: string
  created: boolean
  members: number
  added: number
  removed: number
  left: number
  filtered: number
  flagged: number
  noEmail: number
  state: string
  note: string
}
// `removed` counts people taken off for "Do Not Contact"; `left` counts people
// taken off because they are no longer members; `filtered` counts people taken
// off because they no longer match the People filter. They are reported apart,
// so a big number in one is easy to tell from a big number in another.

// Reads every page of a record search, not just the first 200.
function all(object: string, query: object = {}) {
  const found = []
  for (let page = 1; page <= 50; page += 1) {
    const result = records.find(object, { ...query, pageSize: 200, page })
    found.push(...result.records)
    if (result.records.length === 0 || found.length >= result.total) break
  }
  return found
}

function emailOf(person: Person) {
  return (person.data.email || "").toLowerCase()
}

// The plugin's own object, where an administrator keeps the sync filters.
const FILTERS = "ccsync__syncFilter"

export function run() {
  // Nothing is synced until the keys are saved and the filters say who and
  // what. Each missing piece gets a line in the log, and the screen lists them.
  const ready = connections.get("cc").ready
  const filters = loadFilters(FILTERS)
  if (!ready) console.log("Constant Contact is not set up, so nothing was synced")
  for (const problem of filters.problems) console.log(`${problem}, so nothing was synced`)
  if (!ready || filters.problems.length) {
    store.set("lastRun", { ready: false, keys: ready, ranAt: new Date().toISOString(), problems: filters.problems })
    return
  }
  store.set("lastRun", reconcile(filters))
}

function reconcile(filters: Filters) {
  const account = accountSummary()
  const initiatives = all("initiative", { filters: filters.initiative })
  const people = all("person", {}) as Person[]
  // People who match the People filter. Everyone else is taken off every list
  // they are on, as if they had left the Initiative.
  const matching = new Set(all("person", { filters: filters.person }).map((p) => p.id))
  const outside = new Set<string>()
  for (const person of people) {
    if (!matching.has(person.id) && emailOf(person)) outside.add(emailOf(person))
  }
  const byPersonId = new Map(people.map(p => [p.id, p]))
  const byEmail = new Map<string, Person>()
  for (const person of people) {
    if (emailOf(person)) byEmail.set(emailOf(person), person)
  }

  // Who belongs to which Initiative. A person who declined isn't a member.
  const memberIds = new Map<string, string[]>()
  for (const row of all("participation", {})) {
    if (row.data.status === "declined") continue
    const initiativeId = row.references.initiative && row.references.initiative.id
    const personId = row.references.person && row.references.person.id
    if (!initiativeId || !personId || !matching.has(personId)) continue
    const ids = memberIds.get(initiativeId) || []
    if (!ids.includes(personId)) ids.push(personId)
    memberIds.set(initiativeId, ids)
  }

  const lists = []
  const problems = []
  const totals = { members: 0, added: 0, removed: 0, left: 0, filtered: 0, flagged: 0, noEmail: 0 }
  for (const initiative of initiatives) {
    const entry = syncInitiative(initiative, memberIds.get(initiative.id) || [], byPersonId, byEmail, outside)
    lists.push(entry)
    console.log(
      `${entry.name}: ${entry.members} members, ${entry.added} added, ${entry.removed} marked off, ${entry.left} left the Initiative, ${entry.filtered} outside the People filter, ${entry.flagged} marked Do Not Contact`,
    )
    totals.members += entry.members
    totals.added += entry.added
    totals.removed += entry.removed
    totals.left += entry.left
    totals.filtered += entry.filtered
    totals.flagged += entry.flagged
    totals.noEmail += entry.noEmail
    if (entry.note) problems.push(`${entry.name}: ${entry.note}`)
  }

  return {
    ready: true,
    ranAt: new Date().toISOString(),
    account,
    totals,
    lists,
    problems,
  }
}

function syncInitiative(
  initiative: { id: string; data: { name: string } },
  ids: string[],
  byPersonId: Map<string, Person>,
  byEmail: Map<string, Person>,
  outside: Set<string>,
): Entry {
  const entry: Entry = {
    name: initiative.data.name,
    listId: "",
    created: false,
    members: 0,
    added: 0,
    removed: 0,
    left: 0,
    filtered: 0,
    flagged: 0,
    noEmail: 0,
    state: "",
    note: "",
  }

  // One list per Initiative, named after it. Made the first time it is needed.
  let list = findList(initiative.data.name)
  if (!list) {
    list = createList(initiative.data.name)
    entry.created = true
  }
  if (!list) {
    entry.note = "Constant Contact did not return a list id"
    return entry
  }
  entry.listId = list.list_id

  const on = listMembers(list.list_id)
  const contacts = new Map<string, Contact>()
  for (const contact of on.contacts) {
    const address = contact.email_address && contact.email_address.address
    if (address) contacts.set(address.toLowerCase(), contact)
  }
  if (on.total > on.contacts.length) {
    entry.note = `Only the first ${on.contacts.length} of ${on.total} contacts on the list were checked`
  }

  // The members MissionFlow wants to reach, and the ones it has marked off.
  const wanted: { email: string; first_name: string; last_name: string }[] = []
  const blocked: string[] = []
  const memberEmails = new Set<string>()
  for (const personId of ids) {
    const person = byPersonId.get(personId)
    if (!person) continue
    const email = emailOf(person)
    if (!email) {
      entry.noEmail += 1
      continue
    }
    memberEmails.add(email)
    if (person.data.doNotContact) {
      blocked.push(email)
      continue
    }
    entry.members += 1
    if (!contacts.has(email)) {
      wanted.push({
        email,
        first_name: person.data.firstName || "",
        last_name: person.data.lastName || "",
      })
    }
  }

  // Add the members who aren't on the list yet. This also creates the contact
  // when Constant Contact has never heard of them.
  for (let start = 0; start < wanted.length; start += 500) {
    const batch = wanted.slice(start, start + 500)
    ended(entry, "Adding people", waitActivity(importContacts(list.list_id, batch)))
    entry.added += batch.length
  }

  // Take off the list anyone MissionFlow marks "Do Not Contact", anyone who
  // left the Initiative, and anyone outside the People filter. Contacts that
  // match no one in MissionFlow stay.
  const drop: { contactId: string; why: "removed" | "left" | "filtered" }[] = []
  for (const email of blocked) {
    const contact = contacts.get(email)
    if (contact) drop.push({ contactId: contact.contact_id, why: "removed" })
  }
  for (const email of Array.from(contacts.keys())) {
    if (memberEmails.has(email) || blocked.includes(email)) continue
    if (!byEmail.has(email)) continue
    drop.push({ contactId: contacts.get(email)!.contact_id, why: outside.has(email) ? "filtered" : "left" })
  }
  for (let start = 0; start < drop.length; start += 500) {
    const batch = drop.slice(start, start + 500)
    ended(
      entry,
      "Taking people off the list",
      waitActivity(removeFromList(list.list_id, batch.map((one) => one.contactId))),
    )
    for (const one of batch) entry[one.why] += 1
  }

  // Read each contact's status. Someone who unsubscribed, or whose contact was
  // deleted, gets MissionFlow's "Do Not Contact" box ticked. The plugin never
  // unticks it: to bring someone back, resubscribe them in Constant Contact.
  for (const email of Array.from(contacts.keys())) {
    const contact = contacts.get(email)!
    if (!optedOut(contact)) continue
    const person = byEmail.get(email)
    if (!person) continue
    entry.flagged += 1
    if (!person.data.doNotContact) records.update("person", person.id, { doNotContact: true })
  }

  return entry
}

// Constant Contact runs the change as an activity of its own. Anything but
// "completed" is worth a line in the plugin's log, where an administrator can
// see it, and a note on the screen.
function ended(entry: Entry, what: string, state: string) {
  entry.state = state
  if (state === "completed") return
  const line = state === "missing" ? `${what} did not start` : `${what} ended ${state}`
  entry.note = entry.note ? `${entry.note}. ${line}` : line
  console.log(`${entry.name}: ${line}`)
}
