import { DavStore, MISSING } from "./caldav.mjs";
import { CARDDAV_NS, escapeXml } from "./dav.mjs";
import { allProps, firstProp, textOf, unescapeText } from "./ical.mjs";

const SEARCHED = ["FN", "EMAIL", "TEL", "ORG", "NICKNAME"];
const SKIP_TYPES = new Set(["internet", "pref", "voice", "x400"]);

export function contactsStore(client) {
  return new DavStore(client, CARDDAV_NS, "addressbook-home-set");
}

/**
 * A phone number is written many ways, so a phone-like query asks the server for its last four digits
 * and the full number is compared digit by digit here.
 */
function serverText(query) {
  const digits = query.replace(/\D/g, "");
  if (/^[\d\s+().-]+$/.test(query) && digits.length >= 4) return digits.slice(-4);
  return query;
}

function searchBody(query) {
  const filters = SEARCHED.map(
    (name) => `<a:prop-filter name="${name}"><a:text-match collation="i;unicode-casemap" match-type="contains">${escapeXml(query)}</a:text-match></a:prop-filter>`,
  ).join("");
  return `<?xml version="1.0" encoding="utf-8"?><a:addressbook-query xmlns:d="DAV:" xmlns:a="${CARDDAV_NS}"><d:prop><d:getetag/><a:address-data/></d:prop><a:filter test="anyof">${filters}</a:filter></a:addressbook-query>`;
}

function card(root) {
  return root.components.find((item) => item.name === "VCARD") ?? null;
}

function parts(value) {
  return value.split(/(?<!\\);/).map((part) => unescapeText(part).trim());
}

function typed(prop, value) {
  const types = (prop.params.TYPE ?? "")
    .split(",")
    .map((type) => type.trim().toLowerCase())
    .filter((type) => type.length > 0 && !SKIP_TYPES.has(type));
  return types.length === 0 ? { value } : { value, type: types.join(",") };
}

function nameOf(vcard) {
  const full = textOf(vcard, "FN");
  if (full !== undefined && full.trim().length > 0) return full.trim();
  const n = firstProp(vcard, "N");
  if (n === null) return "";
  const [family = "", given = ""] = parts(n.value);
  return [given, family].filter(Boolean).join(" ");
}

function contactOf(id, vcard, full) {
  const org = firstProp(vcard, "ORG");
  const contact = {
    id,
    name: nameOf(vcard),
    emails: allProps(vcard, "EMAIL").map((prop) => typed(prop, unescapeText(prop.value).replace(/^mailto:/i, ""))),
    phones: allProps(vcard, "TEL").map((prop) => typed(prop, unescapeText(prop.value).replace(/^tel:/i, ""))),
    organization: org === null ? undefined : parts(org.value).filter(Boolean).join(", "),
  };
  if (!full) return contact;
  const note = textOf(vcard, "NOTE");
  return {
    ...contact,
    nickname: textOf(vcard, "NICKNAME"),
    title: textOf(vcard, "TITLE"),
    birthday: textOf(vcard, "BDAY"),
    addresses: allProps(vcard, "ADR").map((prop) => typed(prop, parts(prop.value).filter(Boolean).join(", "))),
    urls: allProps(vcard, "URL").map((prop) => unescapeText(prop.value)),
    note: note !== undefined && note.length > 4_000 ? `${note.slice(0, 4_000)}…` : note,
  };
}

function matches(contact, nickname, query) {
  const needle = query.toLowerCase();
  const text = [contact.name, nickname, contact.organization, ...contact.emails.map((item) => item.value)]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
  if (text.includes(needle)) return true;
  const digits = query.replace(/\D/g, "");
  if (digits.length < 3) return contact.phones.some((item) => item.value.toLowerCase().includes(needle));
  return contact.phones.some((item) => item.value.replace(/\D/g, "").includes(digits));
}

/** The server filters; the result is filtered again here, so a server that ignores the filter still gives a short list. */
export async function searchContacts(store, query, limit) {
  const books = (await store.collections("addressbook")).map((item) => item.id);
  const found = await store.report(books, searchBody(serverText(query)), CARDDAV_NS, "address-data");
  const contacts = [];
  for (const item of found) {
    const vcard = card(item.root);
    if (vcard === null) continue;
    const contact = contactOf(item.id, vcard, false);
    if (!matches(contact, textOf(vcard, "NICKNAME"), query)) continue;
    contacts.push(contact);
  }
  contacts.sort((left, right) => left.name.localeCompare(right.name));
  return { query, contacts: contacts.slice(0, limit), more: contacts.length > limit };
}

export async function getContact(store, id) {
  const item = await store.read(id, "id");
  const vcard = card(item.root);
  if (vcard === null) throw new Error(MISSING);
  return contactOf(id, vcard, true);
}
