# agent-payment-fixtures

Small, runnable checks for how paid-API and agent-payment code behaves when a payment does not go cleanly. Each case is one folder you can run in a minute. No chain, no money: facilitators are local mocks and the buyer uses a throwaway local key.

Not an audit, not a scanner. Each case says what it shows and what it does NOT show.

## Cases

### x402-pr4094-concurrent
Two identical paid calls overlap, with and without x402 PR #4094 (hold the signed payment per purchase). Real `@x402/express` server, mock facilitator that rejects a reused nonce. Run: see `x402-pr4094-concurrent/README.md`.

### x402-settle-outcomes
What does a resource server built on the real `@x402/express` 2.33.0 answer when settlement does not cleanly succeed, and what does the real `@x402/fetch` buyer do next? The facilitator is a local mock; server and client are the real SDK.

Run: `cd x402-settle-outcomes && npm install`, then one of `npm run probe`, `npm run probe:body-hook`, `npm run probe:client`, `npm run probe:client-hook`.

**1. Server answer, SDK defaults (`probe`)**

| Facilitator behaviour | HTTP status | Body | `PAYMENT-RESPONSE` header | `/settle` calls |
|---|---|---|---|---|
| settles | 200 | resource | success, transaction hash | 1 |
| `settlement_pending` with a hash | 402 | `{}` | `settlement_pending` + hash | 2 (server retries once) |
| answers 503 | 402 | `{}` | failure text, no hash | 1 |
| connection dropped, outcome unknown | 402 | `{}` | `fetch failed`, no hash | 1 |

**2. Route option `settlementFailedResponseBody` (`probe-body-hook`)**
The body can be customised; the status stays 402. In the example hook, "pending" is distinguishable (it carries the hash), but "facilitator 503" and "connection dropped" both end up as "no hash, not confirmed". They could be told apart only by parsing the free-text `errorReason` ("Facilitator settle failed (503)..." vs "fetch failed"); there is no structured field for "outcome unknown".

**3. Buyer behaviour (`probe-client`)**
After a failed settle the default buyer does not retry inside one call. A second call starts with a fresh unpaid request and signs a new authorization (two distinct authorizations after two calls), in every failure case including "pending".

**4. Client hook (`probe-client-hook`)**
`onPaymentResponse` receives the settle response, including the hash. If the hook returns `{ recovered: true }`, the built-in retry signs a fresh authorization (two distinct authorizations in one call); it does not resend the original signature.

What it shows: with defaults, "payment may be in flight", "facilitator unavailable" and "outcome unknown" look the same to the buyer by status and body (402, `{}`) and differ only inside the encoded header; and the built-in retry path creates a new authorization.

What it does NOT show:
- anything about a real facilitator or a real chain (the facilitator is a mock, so "double charge" is modelled, not observed);
- whether resending the same signature works against a real facilitator (not tested);
- Python, Go or Java clients and servers;
- how an agent built on a language model reacts to these answers;
- whether any of this is a defect or intended behaviour (maintainers' call). The HTTP transport spec (specs/transports-v2/http.md) maps "payment verification or settlement failed" to 402 and "internal server error during payment processing" to 500, so the SDK's 402 follows it; what the spec does not do is tell "pending", "facilitator unavailable" and "outcome unknown" apart.

Context: x402-foundation/x402 issue #4253 discusses the same failure modes in words; this case is a reproducible run of what the SDK answers.

## License
MIT
