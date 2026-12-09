# agent-payment-fixtures

Small, runnable checks for how paid-API and agent-payment code behaves when a payment does not go cleanly. Each case is one folder you can run in a minute. No chain, no money: facilitators and wallets are local stand-ins.

Not an audit, not a scanner. Each case says what it shows and what it does NOT show.

## Cases

### x402-settle-outcomes
What does a resource server built on the real `@x402/express` 2.33.0 answer a buyer when settlement does not cleanly succeed? The facilitator is a local mock; the server is the real SDK; the buyer re-sends the same `PAYMENT-SIGNATURE`.

Run: `cd x402-settle-outcomes && npm install && npm run probe`

Result with the SDK defaults (one line of JSON per case in the output):

| Facilitator behaviour | HTTP status | Body | `PAYMENT-RESPONSE` header | `/settle` calls |
|---|---|---|---|---|
| settles | 200 | resource | success, transaction hash | 1 |
| `settlement_pending` with a hash | 402 | `{}` | `settlement_pending` + hash | 2 (SDK retries once) |
| answers 503 | 402 | `{}` | failure text, no hash | 1 |
| connection dropped, outcome unknown | 402 | `{}` | `fetch failed`, no hash | 1 |

What it shows: three different situations (payment may be in flight; facilitator unavailable; outcome unknown) look the same to the buyer by status and body (402, `{}`). They differ only inside the encoded header, and the dropped-connection case carries no hash and no "unknown" marker.

What it does NOT show:
- anything about a real facilitator or a real chain (the facilitator is a mock);
- whether the route option `settlementFailedResponseBody` is enough to tell the cases apart (not tested);
- whether this is a defect or intended behaviour (maintainers' call);
- how a given agent or client reacts to these answers.

Context: the open discussion in x402-foundation/x402 issue #4253 describes the same failure modes in words; this case is a reproducible run of what the SDK answers.

## License
MIT
