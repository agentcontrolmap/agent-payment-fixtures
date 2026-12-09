# x402-pr4094-concurrent

What does `@x402/fetch` do when two identical paid calls (same method, URL, body) overlap, before and after x402-foundation/x402 PR #4094 (hold the signed payment per purchase)?

Server: real `@x402/express` 2.33.0. Facilitator: local mock that rejects a reused EIP-3009 nonce. No chain, no money. Client: npm `@x402/fetch` 2.33.0 (BASE) vs a build of the PR head `f5b5845` (PR).

## Run

1. Clone x402-foundation/x402, check out PR 4094 (head `f5b5845`), build `typescript/packages/core` and `typescript/packages/http/fetch`.
2. `npm install`
3. `PR_ROOT=<clone>/typescript/packages SIGN_MS=40 SETTLE_MS=150 OFFS=0,20,60,120,250,400 node probe.mjs offsets`

`SIGN_MS` is the time to create a payment, `SETTLE_MS` the facilitator settle time, `OFFS` the start delay of call B after call A.

## Result (SIGN_MS=40, SETTLE_MS=150)

| B starts after A | BASE 2.33.0 | PR f5b5845 |
|---|---|---|
| 0, 20 ms | both 200, paid 2 | both 200, paid 2 |
| 60, 120 ms | both 200, paid 2 | A 200, **B 402**, paid 1 (settle log shows `REUSED`) |
| 250, 400 ms | both 200, paid 2 | both 200, paid 2 |

In the 60 to 120 ms rows, B re-presents the payment A is still settling. The facilitator rejects the reused nonce, so B gets a 402 and nothing is thrown. This follows from the PR's stated design (one purchase per method, URL and body); the probe only measures what that means for two overlapping calls.

## Not shown

- Real settlement or a real chain; the facilitator is a mock.
- Anything about calls with different bodies or URLs.
- Other client libraries (axios wrapper, Python, Go).
- Timing on other machines: the window where B gets the 402 scales with `SIGN_MS` and `SETTLE_MS`.
