# Research: how Telebirr/CBE verification works

Notes from November 2026 on how the open-source verifiers (verifier-api, tx-verify) and verify.et's public docs check payments, and the receipt endpoints they all read.

## How verification actually works
None of these tools have special access. **They all read the same public receipt pages that Telebirr and CBE give you after a payment**, then pull the details out of them.

| Provider | Customer gives | Where the receipt is read | How the details come out |
|---|---|---|---|
| **Telebirr** | Transaction number, about 10 characters (e.g. `DET…`, `CHQ…`) | `https://transactioninfo.ethiotelecom.et/receipt/<ID>`, an HTML page | Find bilingual labels like `የከፋይ ስም/Payer Name`, `የተከፈለው መጠን/Settled Amount`, `የክፍያው ሁኔታ/transaction status` and read the value next to each |
| **CBE, new links** | The receipt link `mbreciept.cbe.com.et/<token>`, or the token on its own | `mb.cbe.com.et/api/v1/transactions/public/transaction-detail/<token>`, which returns JSON | Read the fields directly |
| **CBE, older receipts** | The `FT…` reference plus the **last 8 digits of the receiver's account** | `apps.cbe.com.et:100/?id=<FT ref><8 digits>`, a **PDF** | Extract the text, then read `Payer`, `Receiver`, `Transferred Amount … ETB`, `Payment Date & Time`, `Reference No.` |

**Who uses which method**
- **[verifier-api](https://www.github.com/Vixen878/verifier-api)** (TypeScript, MIT) and **[tx-verify](https://pypi.org/project/tx-verify/1.1.0/)** (Python) both work exactly this way, using the same URLs.
- **[verify.et](https://verify.et/docs/api)** doesn't say how it checks receipts internally. It returns the same fields (amount, sender, receiver, masked receiver account, reference, time), so it almost certainly reads the same pages. It also adds two things worth copying: a **first-time-seen check** and a **receiver-account match**. Its free plan covers 200 checks a month.

**Their key warnings**
- **Telebirr blocks or times out requests from outside Ethiopia.** verifier-api has to send those requests through a server in Ethiopia. Our site already runs on AletCloud in Addis, which is ideal.
- **CBE's servers have certificate problems.** Both projects switch off certificate checking for CBE. I'd only relax that for CBE's exact web addresses.
- **These pages aren't official APIs.** They can change their layout or block automated requests without warning, and both projects have had to patch for that.
- **Screenshots and PDFs can be edited, and old receipts get re-sent for new orders.** A real check has to fetch the receipt from Telebirr or CBE itself.

## How this project does it
```
src/providers/telebirr.ts   fetch receipt page → read the labelled fields (Amharic/English)
src/providers/cbe.ts        detect link/token vs FT+suffix → JSON API or PDF → same fields
src/verify/checks.ts        compare receipt ↔ order (the rules below)
```
**A payment only counts as verified if all of these hold:**
1. The receipt really comes from Telebirr or CBE (fetched by us; screenshots are never trusted).
2. The status is "Completed".
3. **The receiver** is the shop's own Telebirr number or bank account (masked digits compared), or its name.
4. **The amount** is at least what's due.
5. **The payment date** is after the order was placed.
6. **The transaction ID hasn't already paid for another order** in the same app.

If the receipt page can't be reached or a field is missing, the result is **`needs_manual`**: the shop owner checks in their own banking app, rather than the customer being failed. The owner always has the final say. Every check is logged, keeping only the fields needed, not the raw receipt.

**Caveat:** reading these pages is what every one of these tools does, but it isn't an approved Telebirr or CBE integration and can break when they change their pages. Hosted services such as verify.et are a possible backup.

Sources:
- [Vixen878/verifier-api](https://www.github.com/Vixen878/verifier-api)
- [tx-verify (PyPI)](https://pypi.org/project/tx-verify/1.1.0/)
- [robiabebe/verpay](https://github.com/robiabebe/verpay)
- [NahomAl/ethiobank_receipts](https://awesome.ecosyste.ms/projects/github.com%2Fnahomal%2Fethiobank_receipts)
- [telebirr-receipt (npm)](https://www.npmjs.com/package/telebirr-receipt)
- [verify.et](https://verify.et/) · [API docs](https://verify.et/docs/api) · [Telebirr](https://verify.et/verify/telebirr) · [CBE](https://verify.et/verify/cbe)
- [bernos.et API docs](https://verifyet.bernos.et/api-docs)

