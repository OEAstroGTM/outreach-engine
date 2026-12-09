// ── inboxsupply.js ───────────────────────────────────────────────────────────
// InboxSupply (https://app.inboxsupply.com) — mailbox/domain reseller, same role
// as Inboxing, Cheap Inboxes and Icemail. Same whitelabel platform as Icemail:
// base /api/v1, x-api-key auth, { success, data, message } envelope. Auth:
// x-api-key header (Settings > API Keys in the dashboard).
//
// READ-ONLY BY DESIGN. The API can place orders, top up the wallet, buy prewarm,
// export mailboxes to sequencers and edit DNS — none of that is implemented
// here. Spending and mutation stay human decisions, so those calls are
// deliberately absent rather than present-but-guarded: a function that does not
// exist cannot be invoked by an agent loop.
//
// Endpoints intentionally OMITTED (spend / mutate): POST /order,
// POST /wallet/topup, POST /prewarm/buy, POST /export, and every PUT/DELETE on
// domain, mailbox, dns-records and wallet.
//
// Read surface confirmed from the OpenAPI spec (docs.inboxsupply.com) 2026-12-10:
// workspace, wallet, domain(list/get/available/ns-records/dns-records),
// mailbox(list/get/by-domain/app-password/auth), prewarm, export/{id}.
// (No /mailbox/price, /tags or /webhook on this whitelabel, unlike Icemail.)
import * as core from "./core.js";   // namespace import: runs dotenv, tolerates differing exports

export const INBOXSUPPLY_BASE =
  (process.env.INBOXSUPPLY_API_BASE_URL || "https://app.inboxsupply.com/api/v1").replace(/\/$/, "");

const key = () =>
  (typeof core.cockpitSecret === "function" ? core.cockpitSecret("__global__", "inboxsupply") : undefined)
  ?? process.env.INBOXSUPPLY_API_KEY;

const PAGE_LIMIT = 50;   // API caps `limit` at 50; pages are 1-based via `page`.

async function is(path, query) {
  const k = key();
  if (!k) throw new Error("INBOXSUPPLY_API_KEY is not set");

  const qs = new URLSearchParams();
  for (const [a, b] of Object.entries(query ?? {})) {
    if (b !== undefined && b !== null && b !== "") qs.set(a, String(b));
  }
  const url = `${INBOXSUPPLY_BASE}${path}${qs.toString() ? `?${qs}` : ""}`;

  const res = await fetch(url, { headers: { "x-api-key": k, Accept: "application/json" } });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 200) }; }

  if (res.status === 429) {
    const retry = res.headers.get("retry-after");
    throw new Error(`InboxSupply rate limited (429)${retry ? `; retry after ${retry}s` : ""} — back off before retrying`);
  }
  if (!res.ok || body?.success === false) {
    throw new Error(`InboxSupply GET ${path} → HTTP ${res.status}: ${body?.message ?? body?.raw ?? ""}`);
  }
  return body?.data ?? body;   // unwrap the { success, data, message } envelope
}

// Walk every page: list data nests as data.<collection> with a sibling
// data.total_count. Stops when we have them all.
async function paginate(path, collection, { all = true, max = Infinity, search, ...query } = {}) {
  const out = [];
  let page = 1, total = null;
  for (;;) {
    const d = await is(path, { ...query, search, page, limit: PAGE_LIMIT });
    const rows = d?.[collection] ?? [];
    out.push(...rows);
    total = d?.total_count ?? out.length;
    if (!all || !rows.length || out.length >= total || out.length >= max) {
      return { [collection]: out.slice(0, max === Infinity ? undefined : max), total, fetched: out.length };
    }
    page++;
  }
}

// ── Workspace / wallet (read) ────────────────────────────────────────────────
export const listWorkspaces = () => is("/workspace");
export const getWallet = () => is("/wallet");   // balance read, not a top-up

// ── Domains (read) ───────────────────────────────────────────────────────────
export const listDomains = (opts = {}) => paginate("/domain", "domains", opts);
export const getDomain = ({ id }) => is(`/domain/${encodeURIComponent(id)}`);
// Availability is a lookup, not a purchase. `search` is the domain to check.
export const checkDomainAvailable = ({ search }) => is("/domain/available", { search });
export const getDomainNsRecords = () => is("/domain/ns-records");
export const getDomainDnsRecords = ({ id }) => is(`/domain/${encodeURIComponent(id)}/dns-records`);

// ── Mailboxes (read) ─────────────────────────────────────────────────────────
export const listMailboxes = (opts = {}) => paginate("/mailbox", "mailboxes", opts);
export const getMailbox = ({ id }) => is(`/mailbox/${encodeURIComponent(id)}`);
export const getMailboxesByDomain = ({ id }) => is(`/mailbox/domain/${encodeURIComponent(id)}`);
// These two return LIVE sending credentials — treat the result as secret.
export const getMailboxAuth = ({ id }) => is(`/mailbox/${encodeURIComponent(id)}/auth`);
export const getMailboxAppPassword = ({ id }) => is(`/mailbox/${encodeURIComponent(id)}/app-password`);

// ── Prewarm / exports (read) ─────────────────────────────────────────────────
export const listPrewarm = () => is("/prewarm");
export const getExport = ({ id }) => is(`/export/${encodeURIComponent(id)}`);
