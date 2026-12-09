// Probe: what does the REAL @x402/express server answer a buyer when settle does not cleanly succeed?
// Facilitator is a local mock (no chain, no money). Resource server is the real SDK 2.33.0.
import express from "express";
import http from "node:http";
import { paymentMiddleware } from "@x402/express";
import { x402ResourceServer, HTTPFacilitatorClient } from "@x402/core/server";
import { encodePaymentSignatureHeader, decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { ExactEvmScheme } from "@x402/evm/exact/server";

const NET = "eip155:84532";
const PAYTO = "0x000000000000000000000000000000000000dEaD";
const PAYER = "0x1111111111111111111111111111111111111111";
let mode = "ok";
const calls = { verify: 0, settle: 0 };

const fac = http.createServer((req, res) => {
  let b = ""; req.on("data", d => b += d); req.on("end", () => {
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url === "/supported") return send(200, { kinds: [{ x402Version: 2, scheme: "exact", network: NET }], extensions: [], signers: {} });
    if (req.url === "/verify") { calls.verify++; return send(200, { isValid: true, payer: PAYER }); }
    if (req.url === "/settle") {
      calls.settle++;
      if (mode === "ok") return send(200, { success: true, transaction: "0xabc", network: NET, payer: PAYER });
      if (mode === "pending") return send(200, { success: false, errorReason: "settlement_pending", transaction: "0xabc", network: NET, payer: PAYER });
      if (mode === "unavailable") return send(503, { error: "facilitator unavailable" });
      if (mode === "dropped") return req.socket.destroy();
    }
    send(404, {});
  });
}).listen(4402);

const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: "http://127.0.0.1:4402" }))
  .register(NET, new ExactEvmScheme());
const app = express();
app.use(paymentMiddleware({ "GET /data": { accepts: { scheme: "exact", price: "$0.01", network: NET, payTo: PAYTO }, description: "probe", mimeType: "application/json", settlementFailedResponseBody: async (_req, failure) => ({ contentType: "application/json", body: { settlement: failure.errorReason === "settlement_pending" ? "pending" : (failure.transaction ? "unknown" : "not_confirmed"), transaction: failure.transaction || null } }) } }, server));
app.get("/data", (_q, r) => r.json({ secret: "paid content" }));
const srv = app.listen(4403);
await new Promise(r => setTimeout(r, 1500));

const get = (headers = {}) => new Promise((resolve, reject) => {
  http.get("http://127.0.0.1:4403/data", { headers }, res => {
    let b = ""; res.on("data", d => b += d); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b }));
  }).on("error", reject);
});

const first = await get();
const required = decodePaymentRequiredHeader(first.headers["payment-required"]);
const accepted = required.accepts[0];
const payload = { x402Version: 2, resource: required.resource, accepted, payload: { signature: "0x" + "11".repeat(65), authorization: { from: PAYER, to: PAYTO, value: accepted.amount, validAfter: "0", validBefore: "99999999999", nonce: "0x" + "22".repeat(32) } } };
const sig = encodePaymentSignatureHeader(payload);

for (const m of ["ok", "pending", "unavailable", "dropped"]) {
  mode = m; calls.verify = 0; calls.settle = 0;
  const r = await get({ "PAYMENT-SIGNATURE": sig });
  let pr = null; try { pr = decodePaymentResponseHeader(r.headers["payment-response"]); } catch {}
  console.log(JSON.stringify({ facilitatorMode: m, httpStatus: r.status, body: r.body.slice(0, 80), hasPaymentRequiredHeader: !!r.headers["payment-required"], paymentResponse: pr, facilitatorSettleCalls: calls.settle }));
}
srv.close(); fac.close(); process.exit(0);
