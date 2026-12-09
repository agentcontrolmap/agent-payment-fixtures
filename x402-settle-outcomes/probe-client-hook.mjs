// Probe 2: what does the REAL @x402/fetch buyer do after each settle outcome?
// Same local mock facilitator + real @x402/express server as probe.mjs. The buyer uses a throwaway local key (no funds, nothing on chain).
import express from "express";
import http from "node:http";
import { paymentMiddleware } from "@x402/express";
import { x402ResourceServer, HTTPFacilitatorClient } from "@x402/core/server";
import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme as ServerScheme } from "@x402/evm/exact/server";
import { ExactEvmScheme as ClientScheme } from "@x402/evm/exact/client";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const NET = "eip155:84532";
const PAYTO = "0x000000000000000000000000000000000000dEaD";
let mode = "ok";
let settleCalls = 0;
const nonces = new Set();

const fac = http.createServer((req, res) => {
  let b = ""; req.on("data", d => b += d); req.on("end", () => {
    const send = (c, o) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const body = b ? JSON.parse(b) : {};
    if (req.url === "/supported") return send(200, { kinds: [{ x402Version: 2, scheme: "exact", network: NET }], extensions: [], signers: {} });
    if (req.url === "/verify") return send(200, { isValid: true, payer: body?.paymentPayload?.payload?.authorization?.from });
    if (req.url === "/settle") {
      settleCalls++;
      const payer = body?.paymentPayload?.payload?.authorization?.from;
      if (mode === "ok") return send(200, { success: true, transaction: "0xabc", network: NET, payer });
      if (mode === "pending") return send(200, { success: false, errorReason: "settlement_pending", transaction: "0xabc", network: NET, payer });
      if (mode === "unavailable") return send(503, { error: "down" });
      if (mode === "dropped") return req.socket.destroy();
    }
    send(404, {});
  });
}).listen(4412);

const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: "http://127.0.0.1:4412" })).register(NET, new ServerScheme());
const app = express();
app.use((req, _res, next) => {
  const h = req.headers["payment-signature"];
  if (h) { try { nonces.add(JSON.parse(Buffer.from(h, "base64").toString()).payload.authorization.nonce); } catch {} }
  next();
});
app.use(paymentMiddleware({ "GET /data": { accepts: { scheme: "exact", price: "$0.01", network: NET, payTo: PAYTO }, description: "probe", mimeType: "application/json" } }, server));
app.get("/data", (_q, r) => r.json({ secret: "paid content" }));
const srv = app.listen(4413);
await new Promise(r => setTimeout(r, 1500));

const client = new x402Client().register(NET, new ClientScheme(privateKeyToAccount(generatePrivateKey())));
const seen = [];
client.onPaymentResponse(async (ctx) => {
  seen.push({ errorReason: ctx.settleResponse?.errorReason ?? null, transaction: ctx.settleResponse?.transaction ?? null });
  // example recovery policy: ask the transport to retry whenever settlement did not succeed
  if (ctx.settleResponse && ctx.settleResponse.success === false) return { recovered: true };
});
const pay = wrapFetchWithPayment(fetch, client);

for (const m of ["ok", "pending", "unavailable", "dropped"]) {
  mode = m; settleCalls = 0; nonces.clear();
  const out = {};
  for (const attempt of ["call 1"]) {
    try { const r = await pay("http://127.0.0.1:4413/data"); out[attempt] = r.status; }
    catch (e) { out[attempt] = "threw: " + String(e.message).slice(0, 60); }
  }
  console.log(JSON.stringify({ facilitatorMode: m, ...out, hookSaw: seen.splice(0), distinctSignedAuthorizations: nonces.size, facilitatorSettleCalls: settleCalls }));
}
srv.close(); fac.close(); process.exit(0);
