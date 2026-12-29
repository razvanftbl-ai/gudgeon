# Security Spec — Gudgeon Firebase Auth & Firestore

## 1. Data Invariants
- Collection `/users/{userId}` stores only non-credential user profile fields: `uid`, `name`, `role`, `businessLanguage`, `onboardingComplete`, `createdAt`, `updatedAt`.
- Subcollection `/users/{userId}/robots/{robotId}` stores voice assistant configurations: `id`, `uid`, `name`, `description`, `languageCode`, `voiceId`, `voiceName`, optional `phoneCountryCode`, `phoneNumber`, `phoneConnected` (locked to `false`), `sourceUrl`, `conversation` (<= 100 items), `isActive` (bool, starts `false`), optional `slug`, `createdAt`, `updatedAt`.
- Collection `/publicCalls/{slug}` stores only the minimal assistant routing record (`slug`, `ownerUid`, `robotId`, `companyName`, `description`, `languageCode`, `voiceId`, `isActive`, `createdAt`, `updatedAt`) — never owner email, profile, phone number, or chat history. `allow list: if false` prevents enumeration; only the authenticated owner can `create`, `update`, or `delete` their slug record. Public HTTP/WS endpoints (`/api/public/call/:slug` and `/api/public/live`) return only `{ slug, companyName, isAvailable }` and enforce a 3-minute max call duration plus daily per-robot and per-IP call caps.
- Passwords are never stored in Firestore or `localStorage`. Firebase Authentication manages credentials exclusively.
- Only the authenticated owner (`request.auth.uid == userId`) can `get`, `create`, `update`, or `delete` their own `/users/{userId}` document.
- `list` queries on `/users` are completely disabled (`allow list: if false;`).
- Only the authenticated owner can `get`, `list`, `create`, `update`, or `delete` documents inside `/users/{userId}/robots`.
- `id`, `uid`, and `createdAt` are immutable after creation; `updatedAt` must match `request.time`.
- `role` must be one of `founder_owner`, `ceo`, `manager`, `sales_marketing`, `customer_support`, `other`.
- `businessLanguage` and `languageCode` must be one of `de`, `en`, `es`, `it`, `ru`, `pt`.
- `voiceId` must be one of `Kore`, `Zephyr`, `Aoede`, `Puck`, `Charon`, `Fenrir`.
- `phoneCountryCode` must match `^\+[0-9]{1,5}$`; `phoneNumber` length `<= 32`; `phoneConnected` must be `false`.
- `name` must be a non-empty string with length `1..100`; `description` must be `1..4000`; `voiceName` must be `1..40`; `sourceUrl` length `<= 500`; `conversation` list size `<= 100`.
- `slug` must match `^[a-z0-9]+(-[a-z0-9]+)*$` with length `2..60`.
- `onboardingComplete: true` requires `name`, `role`, and `businessLanguage` to all be present.

## 2. Adversarial ("Dirty Dozen") Payloads Rejected by Rules
1. Unauthenticated `get` on `/users/uid123` → denied (`request.auth == null`).
2. User A reading `/users/userB` → denied (`isOwner` fails).
3. User A running `list` on `/users` → denied (`allow list: if false`).
4. Creating `/users/userA` with `uid: "userB"` → denied (`data.uid == request.auth.uid` fails).
5. Creating `/users/userA` with shadow field `isAdmin: true` → denied (`hasOnly` fails).
6. Updating `/users/userA` with shadow field `password: "secret"` → denied (`hasOnly` and `affectedKeys().hasOnly` fail).
7. Updating `/users/userA` to mutate `uid` or `createdAt` → denied (immutability checks fail).
8. Setting `role: "super_admin"` → denied (`isValidRole` fails).
9. Setting `businessLanguage: "xx"` or robot `languageCode: "xx"` → denied (`isValidBusinessLanguage` fails).
10. Setting `phoneConnected: true` or invalid `phoneCountryCode: "abc"` → denied.
11. User A reading/listing/creating/deleting `/users/userB/robots/bot1` → denied (`isOwner` fails).
12. Creating `/users/userA/robots/bot1` with unknown `voiceId`, > 100 conversation messages, mismatched `id`/`uid`, extra fields, `description` > 4000 chars, or spoofed timestamps → denied.
