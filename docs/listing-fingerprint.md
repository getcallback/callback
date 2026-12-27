# The key of a posting

One posting can have two addresses: the page on the job board, and the page on the employer's own site. `engine/scan.mjs` gives the posting one key, so it is listed once. The key is in the `listing_key` column of `data/scan-history.tsv`. `engine/listing-fingerprint.mjs` makes it.

## What the key is made of

A provider gives three parts as `listingIdentity`:

| Part | What it is |
|---|---|
| `ats_provider` | The provider's name in small letters, such as `greenhouse`. It matches `[a-z][a-z0-9_-]*` |
| `board_slug` | The employer's board at that provider. When a provider has several levels, such as a tenant and a site, all of them |
| `posting_id` | The posting's own number on that board. Never a requisition number, which several postings can share |

- The parts come from the provider's answer, never from an address or a title.
- They are texts, and they are used as they are: `00123` is not `123`, and `REQ-A1` is not `req-a1`. Nothing is trimmed, decoded or turned from a number into a text.
- When a part is missing or empty there is no key, and the other checks for duplicates decide. No key never equals no key.
- A part with spaces around it or a control character is refused, and so is any fourth part.

The address, the company, the title, the place and the text of the post are not in the key.

## How the key is made

`JSON.stringify` of this list, then SHA-256 of its UTF-8 bytes, in small hexadecimal letters after `listing_v1_`:

```js
["listing-fingerprint", 1, ats_provider, board_slug, posting_id]
```

The keys are in people's files. A change to the parts or to this list needs a new version number, and old keys are never made again under new rules.

## Not the same as `fingerprint`

The `fingerprint` column of `data/scan-history.tsv` says how alike the texts of two posts are (`engine/fingerprint-core.mjs`). It is a hint, and it never says that two postings are the same one.
