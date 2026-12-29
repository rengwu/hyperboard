# Pinterest access

The account that manages the developer app and the account that grants read access can be different. Use a [browser handoff](handoffs.md) when the user needs to switch accounts.

## Trial access checks

| Check | Account | Boards | Pins |
| --- | --- | --- | --- |
| Developer account with a temporary token | HTTP 200 | HTTP 200, empty | HTTP 200, empty |
| Personal account with OAuth | HTTP 200, nonempty profile counts | HTTP 403 | HTTP 403 |

The personal account approved the request and the code exchange succeeded. The profile counts establish that the account had saved content. The list requests were denied, so an empty library would be misleading. A second attempt through Hyperboard returned HTTP 403 with Pinterest code 6410 on the board list. Hyperboard discarded that grant.

## Personal accounts are blocked

The denial matches the [Pinner data access restriction](https://developers.pinterest.com/docs/changelog/changelog/#pinner-data-access-denial-error) that Pinterest announced for apps registered from September 14, 2026. Pinterest Support answered our access request on December 23, 2026.

- The restriction covers reading Pins and boards from personal accounts, including the user's own.
- Successful OAuth, user consent and a promise not to store or share data do not lift it.
- API Support cannot approve access. A Pinterest account manager must submit and support the request, and approval is not guaranteed.
- Without an account manager, an agency that runs Pinterest ads for you can ask its representative. The [ads consultation form](https://business.pinterest.com/ads-consultation/) only registers commercial interest. It does not submit an access request.

Do not send another support request or repeat sign-in to fix the 403.

## Current status

Direct sign-in is off by default and hidden from **Add connection**. The code remains. Set `PINTEREST_DIRECT=true` with the app credentials to turn it on for testing. An existing saved sign-in can still be disconnected while it is off.

Open question: the restriction is described in terms of personal accounts, so a business account may be readable. This is untested with a nonempty account, and support has not confirmed it. Check the conversion terms before changing a real account.

Pinterest Archive uses the same official API and OAuth sign-in, so the restriction should apply to it too. This has not been tested with a live account. It is hidden from **Add connection** unless `PINTEREST_ARCHIVE_URL` is set or it is already connected. Its README also notes that storing Pins requires Pinterest's written consent.

## Verification

Check the profile, board list and Pin list independently before saving a connection. Report only status and counts during setup. Keep live reads separate from the optional Pinterest Archive import and agent access.

See [Pinterest authentication](https://developers.pinterest.com/docs/getting-started/set-up-authentication-and-authorization/) and [access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/).
