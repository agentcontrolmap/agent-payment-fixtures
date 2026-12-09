// Independent check of x402 PR #4094 (head f5b5845) against npm baseline @x402/fetch 2.33.0.
// Server: real @x402/express 2.33.0. Facilitator: local mock (no chain, no money).
// Client "worlds": BASE = npm @x402/fetch 2.33.0, PR = build of PR #4094 head.
import express from "express";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { paymentMiddleware } from "@x402/express";
import { x402ResourceServer, HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";

const NET = "eip155:84532";
const PAYTO = "0x000000000000000000000000000000000000dEaD";
const PAYER = "0x1111111111111111111111111111111111111111";
const WINDOW = 300; const SIGN_MS = Number(process.env.SIGN_MS||0); const SETTLE_MS = Number(process.env.SETTLE_MS||0); // maxTimeoutSeconds, short so the probe is fast

// ---- mock facilitator with a tiny "chain" ----
let mode = "ok"; // ok | unavailable | settle_then_drop
const settledNonces = new Set();
const log = { verify: 0, settle: 0 }; const nonceLog = [];
const fac = http.createServer((req, res) => {
  let b = ""; req.on("data", d => b += d); req.on("end", async () => {
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url === "/supported") return send(200, { kinds: [{ x402Version: 2, scheme: "exact", network: NET }], extensions: [], signers: {} });
    let body = {}; try { body = JSON.parse(b); } catch {}
    const auth = body?.paymentPayload?.payload?.authorization || {};
    if (req.url === "/verify") {
      log.verify++;
      if (Number(auth.validBefore) < Date.now() / 1000) return send(200, { isValid: false, invalidReason: "invalid_exact_evm_authorization_valid_before", payer: PAYER });
      return send(200, { isValid: true, payer: PAYER });
    }
    if (req.url === "/settle") {
      log.settle++; if (SETTLE_MS) { await new Promise(r=>setTimeout(r,SETTLE_MS)); }
      if (mode === "unavailable") return send(503, { error: "facilitator unavailable" });
      if (settledNonces.has(auth.nonce)) { nonceLog.push("REUSED:" + auth.nonce.slice(2,8)); return send(200, { success: false, errorReason: "invalid_exact_evm_nonce_already_used", transaction: "", network: NET, payer: PAYER }); }
      settledNonces.add(auth.nonce); nonceLog.push(auth.nonce.slice(2,8)); // money moves
      if (mode === "settle_then_drop") return req.socket.destroy();
      return send(200, { success: true, transaction: "0x" + auth.nonce.slice(2, 10), network: NET, payer: PAYER });
    }
    send(404, {});
  });
}).listen(4412);

const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: "http://127.0.0.1:4412" })).register(NET, new ExactEvmScheme());
const app = express();
app.use(paymentMiddleware({ "GET /data": { accepts: { scheme: "exact", price: "$0.01", network: NET, payTo: PAYTO, maxTimeoutSeconds: WINDOW }, description: "probe", mimeType: "application/json" } }, server));
let delivered = 0;
app.get("/data", (_q, r) => { delivered++; r.json({ secret: "paid content" }); });
const srv = app.listen(4413);
await new Promise(r => setTimeout(r, 1500));

// ---- client worlds ----
const PR_ROOT = process.env.PR_ROOT;
if (!PR_ROOT) { console.error("Set PR_ROOT to <x402 clone>/typescript/packages (PR #4094 head f5b5845, built)."); process.exit(1); }
async function world(name, reconcile) {
  const fetchMod = name === "PR" ? await import(`${PR_ROOT}/http/fetch/dist/esm/index.mjs`) : await import("@x402/fetch");
  const coreClient = name === "PR" ? await import(`${PR_ROOT}/core/dist/esm/client/index.mjs`) : await import("@x402/core/client");
  const scheme = {
    scheme: "exact",
    async createPaymentPayload(x402Version, reqs) { if (SIGN_MS) await new Promise(r=>setTimeout(r,SIGN_MS));
      const nonce = "0x" + randomBytes(32).toString("hex");
      return { x402Version, payload: { signature: "0x" + "11".repeat(65), authorization: { from: PAYER, to: reqs.payTo, value: reqs.amount, validAfter: "0", validBefore: String(Math.floor(Date.now() / 1000) + reqs.maxTimeoutSeconds), nonce } } };
    },
  };
  if (reconcile) scheme.reconcilePaymentPayload = async p => (settledNonces.has(p.payload.authorization.nonce) ? "settled" : "unsettled");
  const client = coreClient.x402Client.fromConfig({ schemes: [{ network: NET, client: scheme }], spendControls: false });
  return { wrapped: fetchMod.wrapFetchWithPayment(globalThis.fetch, client), fetchMod };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(w, label) {
  try {
    const r = await w.wrapped("http://127.0.0.1:4413/data");
    const t = await r.text();
    let d = "";
    if (r.status !== 200 && process.env.DETAIL) {
      const pr = r.headers.get("payment-response"); let er = "-";
      try { er = JSON.parse(Buffer.from(pr, "base64").toString()).errorReason; } catch {}
      d = ` [PAYMENT-REQUIRED hdr: ${r.headers.has("payment-required")}, PAYMENT-RESPONSE errorReason: ${er}, body: ${t.slice(0,60) || "(empty)"}]`;
    }
    return `${label}: HTTP ${r.status}${r.status === 200 ? " (delivered)" : ""}${d}`;
  } catch (e) { return `${label}: THROWS ${e.name}: ${String(e.message).slice(0,160)}`; }
}
function reset() { settledNonces.clear(); log.verify = 0; log.settle = 0; delivered = 0; mode = "ok"; }

const scenario = process.argv[2];
const out = [];
if (scenario === "offsets") {
  for (const [name, reconcile] of [[process.env.ONLY||"BASE", false], ...(process.env.ONLY ? [] : [["PR", false]])]) {
    for (const off of (process.env.OFFS||"0,20,60,120,250,400").split(",").map(Number)) {
      reset();
      const w = await world(name, reconcile);
      const p1 = call(w, "A"); await sleep(off); const p2 = call(w, "B");
      const rs = await Promise.all([p1, p2]);
      out.push(`[${name}] B starts +${String(off).padStart(3)}ms: ${rs.map(x=>x.replace(/: THROWS.*/,": THROWS")).join(" | ")} | paid: ${settledNonces.size} | settle log: ${nonceLog.splice(0).join(",")}`);
    }
  }
  console.log(out.join("\n")); srv.close(); fac.close(); process.exit(0);
}
for (const [name, reconcile] of [["BASE", false], ["PR", false], ["PR", true]]) {
  const tag = `${name}${name === "PR" ? (reconcile ? "+reconcile" : "(no reconcile=unknown)") : ""}`;
  reset();
  const w = await world(name, reconcile);
  if (scenario === "stuck") {
    // facilitator down: nothing is paid. Buyer keeps retrying the same purchase.
    mode = "unavailable";
    out.push(`[${tag}] ` + await call(w, "t=0s  facilitator down"));
    mode = "ok";
    out.push(`[${tag}] ` + await call(w, "t=0s  facilitator back, retry"));
    await sleep((WINDOW + 1) * 1000);
    out.push(`[${tag}] ` + await call(w, `t=${WINDOW + 1}s window over, retry`));
    await sleep(3000);
    out.push(`[${tag}] ` + await call(w, `t=${WINDOW + 4}s retry`));
    out.push(`[${tag}] payments settled: ${settledNonces.size}, delivered: ${delivered}`);
  } else if (scenario === "lost") {
    // payment settles on chain but the answer is lost; buyer retries
    mode = "settle_then_drop";
    out.push(`[${tag}] ` + await call(w, "settle ok but reply lost"));
    mode = "ok";
    out.push(`[${tag}] ` + await call(w, "retry now"));
    await sleep((WINDOW + 1) * 1000);
    out.push(`[${tag}] ` + await call(w, "retry after window"));
    out.push(`[${tag}] payments settled: ${settledNonces.size}, delivered: ${delivered}`);
  } else if (scenario === "parallel") {
    // two intentional identical purchases at the same time, then staggered by 20ms
    const rs = await Promise.all([call(w, "A"), call(w, "B")]);
    out.push(`[${tag}] parallel: ${rs.join(" | ")} | payments settled: ${settledNonces.size}, delivered: ${delivered}`);
    reset();
    const w2 = await world(name, reconcile);
    const p1 = call(w2, "A"); await sleep(25); const p2 = call(w2, "B");
    const rs2 = await Promise.all([p1, p2]);
    out.push(`[${tag}] staggered25ms: ${rs2.join(" | ")} | payments settled: ${settledNonces.size}, delivered: ${delivered}`);
  }
}
console.log(out.join("\n"));
srv.close(); fac.close(); process.exit(0);
