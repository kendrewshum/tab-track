# Self-Identifying Members Design

## Problem

Joining a group currently takes four separate steps, and the last two are the
group owner's job, not the new user's:

1. The user signs up with an email and a display name.
2. The owner creates the group by typing everyone's name, including their own,
   as unlinked ledger members.
3. The owner shares the group by email.
4. The owner opens **App Access** and links each account, including their own,
   to the ledger member typed in step 2.

Until step 4 happens, nobody in the group is "you". Every account already has
a display name from signup, so the app has what it needs to skip steps 2–4.

## Principle

A member is created from, or matched to, the account's display name at the
moment the account joins the group. Linking by hand is only a correction.

Accounts, access grants, and ledger members stay separate concepts. Offline
members with no account are still supported, and the owner's link selector
remains the way to fix a mistake.

## Flows

### Creating a group

The form opens with a **You** row pre-filled with the account's display name.
The creator can shorten or change it for this group. The server creates that
member linked to the creator in the same transaction as the group and the
owner access grant.

Other names are optional. They are for people without an account, or for
anyone the owner wants on the ledger before they join. Anyone with an account
can be invited by email afterwards, and they add themselves.

### Sharing by email

The member selector is now labelled **Joins as**. It defaults to
**A new member using their name**, and the unclaimed members are listed after
it. When the owner leaves the default:

- **Registered email:** access is granted and the account's member is resolved
  immediately.
- **New email:** the invitation stores no member. The member is resolved when
  the invitation is claimed, after signup, when the display name is known.

Resolving a member for an account in a group, in order:

1. If the account is already linked to a member in this group, keep it. This
   covers an account whose access was removed and later granted again.
2. If exactly one *unclaimed* member's name matches the display name (trimmed,
   whitespace collapsed, case-insensitive), link it. This is what makes a
   placeholder the owner typed earlier, such as "Bob", become Bob's account.
3. Otherwise create a new member named after the display name and link it.

Ambiguous matches, where two unclaimed members share the name, never link
silently. A new member is created instead, and the owner can correct it.

An explicitly chosen member keeps its current behaviour. If an invitation's
chosen member is claimed by someone else before the invitation is accepted,
the claim falls back to the resolution above rather than leaving the account
without a member.

### Accounts that already exist without a member

Groups made before this change, and legacy access grants, still have accounts
with access but no linked member. When such an account opens the group, a
**Which one is you?** card lists the unclaimed members and offers
**I'm not listed — add me as {display name}**. A member matching the display
name is preselected. Choosing one links it to the account. The owner's link
selector is still available, but nobody has to wait for the owner.

The card is shown only while the viewer has no linked member. The server
action re-checks that and accepts only an unclaimed member of the same group.
Repeating the action after it has succeeded does nothing.

## Payoff

With the viewer reliably linked, the expense form defaults **Paid by** to the
viewer's member instead of whichever member was created first.

## Data model

No migration. The design uses existing columns: `users.display_name`,
`members.user_id`, and the `(group_id, user_id)` unique index. The index
remains the final guard against an account getting two members in one group.

## Code layout

- `src/lib/member-identity.ts`: a pure planner that applies the resolution
  rules to a display name and the group's unclaimed members.
- `src/lib/server/self-member.ts`: `ensureSelfMember`, which runs the
  resolution inside a caller's transaction, and `claimSelfMember`, used by the
  group page card.
- `createGroup`, `shareGroup`, and `claimGroupInvitation` call
  `ensureSelfMember` inside their existing transactions.

## Automated coverage

- Unit: name normalisation, single/ambiguous/no matches, and the empty display
  name fallback.
- Database: `ensureSelfMember` keeps an existing link, links a unique match,
  creates when ambiguous, and stays scoped to the group. `shareGroup` and
  invitation claims resolve a member when none is chosen. `claimSelfMember`
  rejects claimed and cross-group members and is idempotent.
- E2E: creating a group marks the creator as "you". An invited user signs up
  and appears as a member under their own name with no owner linking. An
  account without a member claims itself from the card.

## Out of scope

- Inviting by email from the create-group form.
- Changing a display name after signup.
- Merging two members that turn out to be the same person.
