# Embed protocol `olib-embed/1` (INT-03)

**Status: draft v1, 21 Dec 2026. High tier (security): needs review by the owner and the security reviewer before it is called accepted.**
**Not wired:** the validator exists in the CORE block of `index.html` and is unit tested, but nothing in the app sends or listens yet. Embed mode must wait for INT-01 (launch code) and INT-02 (parent-origin policy). Until then the app's behaviour is unchanged.

Blueprint source: Level 1 "Secure iframe" and "Embed security and reliability", Phase 6, INT-03 (P0): *explicit target origin; source, origin, schema and payload validation; versioned messages.* The sandboxed simulation channel `olib-sim/1` (CONTRACTS section 6) is a different, separate protocol.

## 1. What this protocol is for, and what it is not

It lets the embedded app and the parent page (the customer's site or LMS) exchange a small, fixed set of **display and progress hints**.

- **Not authentication.** Who the learner is comes from the one-time launch code checked on the server (INT-01), never from a message.
- **Not authorisation.** Which parents may embed the app is decided by the server's `frame-ancestors` policy (INT-02). The message allowlist is a second layer, not a replacement.
- **Not a source of truth.** Everything the app reports is client-reported and can be wrong or forged. A parent page may show it, but must not use it as an official grade or completion record. Official results come from the server through the API (INT-05) after sync. This is the blueprint's "offline assessment trust level".
- **Not a way to drive the app.** The parent cannot navigate the app, read its data, or run anything in it. The only message the parent may send is `init` (display preferences).

## 2. Envelope

Every message is a plain object with **exactly** these five keys, no others:

| Key | Rule |
|---|---|
| `type` | The string `olib-embed`. Anything else is not ours: ignore it silently (browsers and extensions send many other messages). |
| `v` | Whole number. This document defines `1`. Any other number is rejected as `unsupported_version`. |
| `event` | One of the events below for this direction. |
| `seq` | Whole number from 0 to 2147483647, rising by one or more for each message from one sender in one session. |
| `payload` | A plain object with exactly the fields of that event (section 3). No extra fields. |

Only own data properties count. Objects with getters, symbol keys, arrays, `null` or class instances are rejected. Text fields are matched against strict patterns, so there is no free text, no markup and no length surprise. Nothing a sender wrote is ever copied into an error reply.

## 3. Events

### App to parent (`toParent`)

| Event | Payload | Notes |
|---|---|---|
| `ready` | `versions`: list of 1 to 5 whole numbers (1 to 99) | First message after launch. Lists the protocol versions the app speaks. |
| `resize` | `height`: whole number 0 to 20000 | CSS pixels the parent should give the frame. |
| `navigation` | `view`: `[a-z0-9-]`, 1 to 32 characters; optional `course_id`: `[A-Za-z0-9._-]`, 1 to 64 | Where the learner is. Names, titles and text are never sent. |
| `progress-updated` | `course_id`; `percent`: number 0 to 100 | A progress hint for a progress bar. Not a grade. |
| `assignment-completed` | `assignment_id`, `course_id`; `status`: `completed`, `passed` or `not-passed`; optional `score_percent`: number 0 to 100 | A hint. The official result is the server record. |
| `error` | `code`: `launch_failed`, `storage_unavailable`, `unsupported_version` or `internal`; `retryable`: true or false | Codes only, never a message or a stack. |

### Parent to app (`toApp`)

| Event | Payload | Notes |
|---|---|---|
| `init` | `locale`: for example `en`, `ur`, `pt-BR` (2 to 3 letters, then up to two parts of 2 to 8 letters or digits); `reduce_motion`: true or false | Display preferences only. |

Sending an event in the wrong direction is rejected (`wrong_direction`). An event not in these tables is rejected (`unknown_event`).

## 4. Examples

These blocks are read and checked by the unit tests, so they cannot drift from the code.

```json toParent
{"type":"olib-embed","v":1,"event":"ready","seq":0,"payload":{"versions":[1]}}
```
```json toParent
{"type":"olib-embed","v":1,"event":"resize","seq":1,"payload":{"height":640}}
```
```json toParent
{"type":"olib-embed","v":1,"event":"navigation","seq":2,"payload":{"view":"course","course_id":"c-intro-1"}}
```
```json toParent
{"type":"olib-embed","v":1,"event":"progress-updated","seq":3,"payload":{"course_id":"c-intro-1","percent":42.5}}
```
```json toParent
{"type":"olib-embed","v":1,"event":"assignment-completed","seq":4,"payload":{"assignment_id":"a-17","course_id":"c-intro-1","status":"passed","score_percent":85}}
```
```json toParent
{"type":"olib-embed","v":1,"event":"error","seq":5,"payload":{"code":"storage_unavailable","retryable":false}}
```
```json toApp
{"type":"olib-embed","v":1,"event":"init","seq":0,"payload":{"locale":"en","reduce_motion":true}}
```

## 5. Rules for the sender

1. Use `embedTarget(origin, allow)` to get the `targetOrigin` for `postMessage`. It returns one exact allowed origin, or an empty string, and **never** `*`. If it returns an empty string, do not send.
2. Build messages with `embedMake(dir, event, payload, seq)`. It applies the same rules as the receiver, so an invalid message is never sent.
3. The app sends `ready` once the launch has been validated by the server, and `error` with `launch_failed` if it has not.

## 6. Rules for the receiver

Check in this order, using `embedAccept(ev, ctx)`:

1. **Source.** `event.source` must be the window you expect: `window.parent` for the app, the embedded frame's `contentWindow` for the parent. Otherwise `bad_source`.
2. **Origin.** `event.origin` must equal one of the allowed origins exactly. `null` (a sandboxed frame), a subdomain look-alike, a different port, `http` and any wildcard all fail (`bad_origin`).
3. **Shape.** Envelope, version, event, `seq` and payload as in sections 2 and 3.
4. **Order.** Pass the last accepted `seq` for that sender as `lastSeq`. A `seq` that is not higher is `replay`.

What to do with the result:

- `foreign`, `bad_source`, `bad_origin`: drop silently. These are not our traffic.
- Any other failure came from an allowed origin and is a bug or an attack: drop the message and count it. Do not reply with the content.
- Never act on a message that did not pass. Use only the clean copy in `msg`, not the original object.

## 7. Allowed origins

An allowed origin is exactly `https://host` or `https://host:port`: lower case, no path, no query, no fragment, no user name, no wildcard, no IP address, no single-label host. Port 443 is dropped. `http://localhost` and `http://127.0.0.1` are accepted only when `dev` is true, and only for local testing. `embedAllowlist(list)` returns the accepted origins and the rejected entries, so a configuration screen can show what was refused. An empty list allows nothing.

Where the list comes from at run time (per tenant, from the server) is decided in INT-01 and INT-02. It must never come from the message itself or from the URL.

## 8. Versioning

- A change that adds an event, adds an optional field or widens a range is **compatible** and keeps `v: 1`. Receivers built for `v: 1` reject unknown events and fields, so the sender may only use them after `init` or `ready` shows that both sides speak the newer rules. That negotiation is not defined in v1.
- A change that removes or renames anything, or makes a field required, is a new `v`. A receiver that does not know the `v` rejects it as `unsupported_version`. The app then tells the parent with `error` / `unsupported_version` and stays usable on its own.
- `ready.versions` lists every `v` the app speaks.

## 9. Known limits and open decisions

- **Browser storage in a third-party frame** may be blocked or cleared. An offline-first partner needs the first-party subdomain route (INT-04). The app reports `storage_unavailable` instead of failing silently.
- **Rate limits and flood control** are not in v1. A hostile parent can still send many valid `init` messages; the receiver should ignore repeats.
- **Event list.** The six app events are the blueprint's list. Whether `view` needs a fixed list of names, and whether `course_id` may be exposed to every partner, are owner decisions.
- **Not verified:** nothing here has run in a real browser with a real parent page. The unit tests check the validator only.
- No security, privacy or compliance claim is made. This is a protocol draft for review.

## 10. Tests

`test/unit/embed-protocol.test.js` covers: origin parsing (accepts and rejects), the allowlist, the target origin, every event valid and every field invalid, wrong source, wrong origin, look-alike origins, wrong direction, versions, `seq` and replay, getters and symbol keys, `__proto__` keys, cross-realm objects, a seeded random mutation run (3000 cases, no throw), copy safety, and the examples in this file.
