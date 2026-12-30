import { http } from "mission-flow"

const API = "https://api.cc.email/v3"

// Every call goes through the "cc" connection, so MissionFlow adds the keys
// and the address may only be api.cc.email. Each call waits for its answer.
function call(path: string, method: "GET" | "POST" = "GET", body?: object) {
  const response = http.fetch(API + path, {
    connection: "cc",
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const detail = typeof response.body === "string" ? response.body.slice(0, 200) : ""
    throw new Error(`Constant Contact ${method} ${path} failed (${response.status}): ${detail}`)
  }
  return response.json()
}

// Whose account the saved keys belong to. Used to check the keys when an
// administrator saves them, and shown on the screen.
export function accountSummary() {
  const body = call("/account/summary")
  return {
    id: body.encoded_account_id,
    name: body.organization_name,
    firstName: body.first_name,
    lastName: body.last_name,
  }
}

// The list with this exact name, or nothing. Constant Contact allows two lists
// with the same name, so the first match is used.
export function findList(name: string) {
  const body = call(`/contact_lists?name=${encodeURIComponent(name)}`)
  for (const list of body.lists || []) {
    if (list.name === name) return list
  }
  return null
}

// A list that isn't there yet. Made as a normal list, not a favourite.
export function createList(name: string) {
  const body = call("/contact_lists", "POST", { name, favorite: false })
  return body.list_id ? body : null
}

// The contacts on one list, each with its email permission status. One page
// holds up to 500, which is more than a list usually has.
export function listMembers(listId: string) {
  const body = call(`/contacts?lists=${listId}&status=all&limit=500&include_count=true`)
  return {
    contacts: body.contacts || [],
    total: body.contacts_count || 0,
  }
}

// Creates any contacts Constant Contact doesn't have, and puts them all on
// the list. This is a background job, so it returns an activity to follow.
export function importContacts(listId: string, contacts: { email: string; first_name?: string; last_name?: string }[]) {
  return call("/activities/contacts_json_import", "POST", {
    import_data: contacts,
    list_ids: [listId],
  }).activity_id
}

// Takes the given contacts off one list. Their contacts stay, so a person
// who comes back to an Initiative is put on the list again without retyping.
export function removeFromList(listId: string, contactIds: string[]) {
  return call("/activities/remove_list_memberships", "POST", {
    list_ids: [listId],
    source: { contact_ids: contactIds },
  }).activity_id
}

// Bulk work takes time. Constant Contact reports when it has finished. Three
// peeks at the activity, then the job is left to finish on its own.
export function waitActivity(activityId: string) {
  if (!activityId) return "missing"
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const activity = call(`/activities/${activityId}`)
    if (activity.state !== "processing" && activity.state !== "initialized") return activity.state
  }
  return "processing"
}
