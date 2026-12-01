# How Dodo Payments credit packs work for Orca

Research for issue #11. Sources were read on 2026-12-01: the Dodo Payments docs at docs.dodopayments.com, the pricing page at dodopayments.com/pricing, and the TypeScript SDK `dodopayments` version 2.63.1 ([source](https://github.com/dodopayments/dodopayments-typescript)). Nothing was created or changed in any Dodo account.

## Answer

**Sell each credit pack as a Dodo one-time product, open a Checkout Session from the Hono API for every purchase, and keep the credit balance in Orca's own Postgres ledger. Grant credits only from a verified `payment.succeeded` webhook. Do not use Dodo's Credit-Based Billing as the balance of record.**

- **Checkout:** Use one "Single Payment" product per pack size. The API creates a Checkout Session for the signed-in user and redirects to its `checkout_url`. Do not use static payment links. Their `metadata_*` values are plain query parameters that the buyer can edit, so they cannot be trusted to name the Clerk user.
- **Linking to Clerk:** On a user's first purchase, create a Dodo customer with `metadata.clerk_user_id` and store the returned `customer_id` on the Orca user. Every later session passes `customer: { customer_id }` and `metadata: { clerk_user_id, pack_id }`. Session metadata ends up on the resulting payment, and the payment webhook carries it.
- **Ledger in Postgres, not Dodo credits:** Dodo's credits are built for subscription and meter billing. Dodo says it "doesn't block usage when a balance reaches zero". Meter deduction runs in a background worker every minute. Reading the balance is an HTTP call to Dodo. One-time credits expire after 30 days unless changed. Orca needs to check and reserve credits before each model call, in the same database transaction as the run, so the ledger belongs in Postgres.
- **Webhooks:** Verify the Standard Webhooks signature on the raw body. Deduplicate on the `webhook-id` header and add a unique constraint on `payment_id` for grants. On `payment.succeeded`, add credits. On `refund.succeeded` and on a dispute, remove them. Map each event back to the Orca user through `payment_id`. `payment.failed` and `payment.cancelled` need no ledger change.
- **Tax and fees:** Dodo is the Merchant of Record. It calculates, collects and remits sales tax and VAT, and appears as the seller on the customer's statement. Standard fees are 4% + 40¢ per transaction, plus 1.5% for cards from outside the US. Fees are charged on the total including tax. A refund costs $1 and a dispute costs $30. The original transaction fee is not returned on a refund.
- **Test mode:** Test mode has its own API keys, products and webhooks at `https://test.dodopayments.com`. Card `4242424242424242` succeeds and `4000000000000002` declines. A refund in test mode needs enough test balance to cover it.

## Findings

### 1. One-off checkout: Checkout Sessions, not payment links

- Dodo calls Checkout Sessions "the recommended path for most integrations". Static payment links are for when "You want a shareable URL with no code." ([Integration Guide](https://docs.dodopayments.com/developer-resources/integration-guide))
- A static payment link is `https://checkout.dodopayments.com/buy/{product_id}`, and "Custom metadata fields" are passed as query parameters, "for example `metadata_orderId=123`". ([Integration Guide, Payment Links](https://docs.dodopayments.com/developer-resources/integration-guide)) Because metadata travels in the URL the buyer opens, the buyer can change it. That rules payment links out for attributing a purchase to a Clerk user. This is an inference from how the feature works; the docs do not discuss tampering.
- A Checkout Session is created server-side with `POST /checkouts` and returns `session_id` and `checkout_url`. "Checkout sessions expire after 24 hours by default", and "The `checkout_url` is not reusable. Generate a fresh session for each customer and payment attempt." ([Checkout Sessions](https://docs.dodopayments.com/developer-resources/checkout-session))
- After payment the customer is sent to `return_url` with `payment_id` and `status` as query parameters. ([Checkout Sessions](https://docs.dodopayments.com/developer-resources/checkout-session)) These parameters only drive the "thank you" screen. Credits come from the webhook.
- A one-time product is a "single upfront charge, no renewals". ([One-Time Payments](https://docs.dodopayments.com/features/one-time-payment-products)) Product `tax_category` is one of `digital_products`, `saas`, `e_book`, `edtech`, `live_tutoring`. ([SDK `TaxCategory`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/misc.ts))
- Overlay and inline checkout run the same session inside Orca's page if a redirect is not wanted. ([Integration Guide](https://docs.dodopayments.com/developer-resources/integration-guide))
- The Hono adaptor `@dodopayments/hono` provides `Checkout({ type: 'session' })` and `Webhooks({ webhookKey, onPaymentSucceeded, onRefundSucceeded, ... })` handlers. The webhook handler "reads the raw request body itself" and verifies the Standard Webhooks headers. ([Hono Adaptor](https://docs.dodopayments.com/developer-resources/hono-adaptor))
- Static payment links are fine for a "no code" landing page, but every purchase then has to be matched to a user by email. That is not reliable, because "Checkout can create a new customer record for a returning email". ([Customer Blocklist](https://docs.dodopayments.com/features/customer-blocklist))

### 2. Dodo's Credit-Based Billing compared with Orca's own ledger

What Dodo offers ([Credit-Based Billing](https://docs.dodopayments.com/features/credit-based-billing)):

- Credits are "Custom Unit" (tokens, API calls, any unit, 0 to 10 decimal places) or "Fiat Credits" (a currency balance). Credits attach to products as entitlements, at most 5 per product. "One-time credit products are ideal for credit top-up packs."
- Credits are deducted by usage meters, or "manually via the dashboard or API". Meter-based deduction: "A background worker processes events every minute, aggregates them ... and applies FIFO ... deduction."
- "Dodo Payments doesn't block usage when a balance reaches zero. If you don't want customers to keep using the service without credits, check the balance in your application before serving the request."
- Credit expiry choices are 7, 30 (default), 60, 90, custom days, or Never. "Precision cannot be changed after the credit is created."
- There is a full ledger (credit added, deducted, expired, refund, manual adjustment, and so on), and `credit.*` webhooks for each ledger change. The ledger events carry the `metadata` of the source payment. ([Credit-Based Billing Webhooks](https://docs.dodopayments.com/developer-resources/webhooks/intents/credit))
- A ledger entry API (`creditEntitlements.balances.createLedgerEntry`) accepts an `idempotency_key` and rejects a repeat with `409 Conflict`. ([SDK `balances.ts`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/credit-entitlements/balances.ts)) Dodo's own prepaid tutorial checks the balance with an API call, sends the email, then writes a debit. ([Build a Prepaid Email Service](https://docs.dodopayments.com/developer-resources/build-a-prepaid-email-service-with-credit-based-billing))
- Customer Wallets are a different feature. They hold currency credit that Dodo applies to future subscription charges, and they "can't be withdrawn or refunded". They are not for usage units. ([Customer Wallets](https://docs.dodopayments.com/features/customer-wallet))

Why Orca should keep its own ledger:

- An agent run spends credits continuously, as model tokens and possibly sandbox time. Orca has to check the balance and reserve or charge credits before each step, and stop a run that runs out (issue #14). Dodo does not block at zero, its meter deduction lags by up to a minute, and every balance read is a network call to Dodo. Dodo's tutorial pattern, which checks then debits in separate calls, can race when one user runs two things at once. A Postgres ledger can do the check and the debit in one transaction, with row locks.
- Dodo's 30-day default expiry would surprise users of prepaid packs unless it is set to Never. With an own ledger Orca decides expiry itself.
- Orca still uses Dodo for what it does well: checkout, tax, receipts, refunds and the payment record. The `payment_id` links each ledger grant to the Dodo payment.
- Cost of this choice: Orca builds the balance display and the low-balance alert itself, and Dodo's Customer Portal will not show a credit balance.

### 3. Linking a payment to a Clerk user

- Checkout Session `customer` takes either `{ customer_id }` for an existing customer, or `{ email, name, phone_number }` to create a new one. ([Checkout Sessions](https://docs.dodopayments.com/developer-resources/checkout-session))
- Customers can be created with `metadata`. ([Create Customer](https://docs.dodopayments.com/api-reference/customers/create-customer)) The payment's `customer` object (`CustomerLimitedDetails`) includes `customer_id`, `email`, `name` and `metadata`. ([SDK `payments.ts`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/payments.ts))
- Metadata rules: keys up to 40 characters, string values up to 500 characters, up to 50 pairs. "The API can't search or filter by metadata, but it returns metadata in API responses and webhooks." ([Metadata Guide](https://docs.dodopayments.com/api-reference/metadata))
- Checkout Session metadata reaches the payment. `GET /checkouts/{id}` "doesn't return `metadata` ... To read the metadata you attached when you created the session, retrieve the resulting payment". ([Metadata Guide](https://docs.dodopayments.com/api-reference/metadata)) The `payment.succeeded` webhook's `data` is the full `Payment` object, including `metadata`, `customer`, `payment_id`, `checkout_session_id`, `product_cart`, `total_amount`, `tax` and `currency`. ([SDK `payments.ts`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/payments.ts), [SDK `webhooks.ts`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/webhooks/webhooks.ts))
- "Checkout can create a new customer record for a returning email." ([Customer Blocklist](https://docs.dodopayments.com/features/customer-blocklist)) Passing a stored `customer_id` avoids duplicate customers.
- The Metadata Guide says not to "Rely on metadata for critical business logic". ([Metadata Guide](https://docs.dodopayments.com/api-reference/metadata)) A safer design: when the API creates the session, store a pending purchase row (`session_id`, Clerk user, pack). The webhook then matches on `checkout_session_id` and `customer.customer_id`, and `metadata.clerk_user_id` is a cross-check.

### 4. Webhooks: events, verification, idempotency

- Payment events are `payment.succeeded`, `payment.failed`, `payment.processing` and `payment.cancelled`. Refund events are `refund.succeeded` and `refund.failed`. Dispute events are `dispute.opened`, `challenged`, `accepted`, `cancelled`, `expired`, `won` and `lost`. ([Webhook Events Guide](https://docs.dodopayments.com/developer-resources/webhooks/intents/webhook-events-guide))
- "Dodo Payments webhooks follow the Standard Webhooks specification." Each request has `webhook-id`, `webhook-signature` and `webhook-timestamp` headers. The signed content is `{id}.{timestamp}.{body}` on the raw body, using HMAC-SHA256 with the base64-decoded secret after the `whsec_` prefix. Compare in constant time and reject stale timestamps; "The Standard Webhooks libraries allow 5 minutes". The SDK has `client.webhooks.unwrap(body, { headers })`. ([Webhooks](https://docs.dodopayments.com/developer-resources/webhooks)) The TypeScript SDK depends on the `standardwebhooks` package. ([SDK package.json](https://github.com/dodopayments/dodopayments-typescript/blob/main/package.json))
- Delivery: 30-second timeout. Up to 8 attempts over about 27 hours (immediately, 5 s, 5 min, 30 min, 2 h, 5 h, 10 h, 10 h). Any non-2xx response is a failure. Failed messages can be replayed from the dashboard. ([Webhooks](https://docs.dodopayments.com/developer-resources/webhooks))
- Idempotency: "Each webhook includes a unique `webhook-id` header. Store this ID to detect and skip duplicate events, since retries may deliver the same event multiple times." Record the ID only after processing succeeds. ([Webhooks](https://docs.dodopayments.com/developer-resources/webhooks))
- Ordering: "Events may arrive out of order ... You always receive the latest payload state at delivery time." ([Webhooks](https://docs.dodopayments.com/developer-resources/webhooks)) A `refund.succeeded` could therefore arrive before its `payment.succeeded`, so the handler must cope with that.
- Do not rely on IP allowlists; "Always verify the `webhook-signature` header instead." ([Webhooks](https://docs.dodopayments.com/developer-resources/webhooks))
- Each endpoint has its own secret, and when rotated "The old secret remains valid for 24 hours". If no events are selected, the endpoint "receives every event type". ([Webhooks](https://docs.dodopayments.com/developer-resources/webhooks))
- Local development: the Dodo CLI forwards test-mode webhooks with `dodo wh listen`. ([Test Mode vs Live Mode](https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode))

### 5. Refunds and disputes

- The `Refund` object has `refund_id`, `payment_id`, `amount`, `currency`, `is_partial`, `status`, `reason` and its own `metadata`. ([SDK `refunds.ts`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/refunds.ts)) The refund's metadata is not the payment's metadata, so the handler finds the Orca user through `payment_id`.
- Refunds can be full or partial, via the dashboard or the Create Refund API. "Only one refund per payment can be in progress." Customers must ask within 7 days. Merchants can refund for up to 30 days from the payment date by default, and after that "refunds are not allowed". ([Refunds](https://docs.dodopayments.com/features/transactions/refunds))
- On a refund, Dodo debits the refund amount and a refund fee, and returns the tax. "The **Payment Fees** entry has no reversal, so Dodo Payments does not return the transaction fees on the original payment when you refund it." The refund is paid from the merchant balance, so it can fail if the balance is too low. ([Refunds](https://docs.dodopayments.com/features/transactions/refunds))
- The `Dispute` object has `dispute_id`, `payment_id`, `amount`, `dispute_stage` and `dispute_status`. ([SDK `disputes.ts`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/disputes.ts)) With a MoR, chargeback liability stays with the merchant: "You, with Dodo's dispute tools". ([MoR Introduction](https://docs.dodopayments.com/features/mor-introduction))
- Policy Orca needs to set (see open questions): how many credits a partial refund removes, and whether the balance can go negative when the credits are already spent.

### 6. Tax and Merchant of Record

- "Dodo Payments operates as your **Merchant of Record (MoR)**. We are the legal seller of your digital products." Dodo appears on bank statements and receipts, handles VAT/GST registration, calculation, filing and remittance, and handles PCI compliance. ([MoR Introduction](https://docs.dodopayments.com/features/mor-introduction))
- Prices are tax-exclusive by default. Tax-inclusive pricing is a per-product toggle, and Dodo then works out the tax portion "based on customer location and tax category". ([Tax Inclusive Pricing](https://docs.dodopayments.com/features/tax-inclusive-pricing))
- The `Payment` object has `total_amount` ("including tax"), `tax`, and `settlement_amount` in the settlement currency. ([SDK `payments.ts`](https://github.com/dodopayments/dodopayments-typescript/blob/main/src/resources/payments.ts)) Orca should grant credits by pack (product ID), not by amount paid, so tax and currency do not change the credits a user receives.
- Live payments and payouts start only after the account passes verification. ([Test Mode vs Live Mode](https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode))

### 7. Fees

- Standard plan: "4% + 40¢ per transaction". "+1.5%" for "cards and APMs outside US". "+0.5%" for subscriptions, which does not apply to one-time packs. PayPal and BNPL each add "+3%". Refunds cost "$1 per refund". Disputes cost "$30 per dispute". A USD SWIFT payout costs $25. ([Pricing](https://dodopayments.com/pricing))
- "Transaction fees are calculated on the total amount including tax." The worked example: $230 paid including $30 VAT, an international card, payout $186.95. ([MoR Introduction](https://docs.dodopayments.com/features/mor-introduction))
- There is a payout fee of "$5 for payouts below $1,000". The minimum payout threshold can be set to 50 or more. ([Payouts Process](https://docs.dodopayments.com/features/payouts/payout-structure))
- Effect on pack sizes (arithmetic, not from the docs): on a $5 pack the fixed 40¢ alone is 8%, so the total fee is about 12% domestic and 13.5% international. On a $20 pack it is 6% and 7.5%. Pack pricing in issue #14 should account for this.

### 8. Test mode

- "Each mode has its own API keys, products, and webhooks." Test mode uses `https://test.dodopayments.com`, and the TypeScript SDK uses `environment: 'test_mode'`. A product can be copied from test mode to live mode. ([Test Mode vs Live Mode](https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode))
- Test mode can simulate failed payments and refunds, but there is no fraud detection and no cart value limit. "Test mode sends real customer emails to the real recipient address", up to 100 a week. ([Test Mode vs Live Mode](https://docs.dodopayments.com/miscellaneous/test-mode-vs-live-mode))
- Test cards: `4242424242424242` succeeds, `4000000000000002` gives a generic decline, `4000000000009995` gives insufficient funds. ([Testing Process](https://docs.dodopayments.com/miscellaneous/testing-process))
- "The balance rule also applies in test mode. To test a refund end to end, including the `refund.succeeded` webhook, complete enough test payments that your test-mode balance covers the refund amount." ([Refunds](https://docs.dodopayments.com/features/transactions/refunds))

### 9. Resulting flow

1. The user picks a pack in `apps/web`. An oRPC call to `apps/api` gets or creates the user's Dodo customer, inserts a `pending` purchase row, creates a Checkout Session with `customer_id`, `product_cart: [{ product_id, quantity: 1 }]`, `metadata: { clerk_user_id, pack_id }` and `return_url`, then returns `checkout_url`.
2. A Hono route outside oRPC receives Dodo webhooks, verifies them on the raw body, and records `webhook-id` in a processed-events table in the same transaction as the ledger write.
3. On `payment.succeeded`, insert a `+credits` ledger row with a unique `payment_id`, and mark the purchase paid.
4. On `refund.succeeded`, insert a `-credits` row keyed by `refund_id`. On `dispute.opened` or `dispute.lost`, insert a `-credits` row keyed by `dispute_id`, depending on the chosen policy.
5. On `payment.failed` or `payment.cancelled`, mark the purchase failed and leave the ledger unchanged.

## Open questions and unverified points

- **Refunds and Dodo-native credits:** The ledger has a "Refund" type ("Credits refunded"), and the refund docs mention a `credits` line item. The docs do not say whether refunding a payment automatically takes back Dodo-native credits. This does not matter if Orca keeps its own ledger.
- **`webhook-id` across retries:** The docs say to deduplicate on it, which implies it stays the same across retries of one event. They do not state this in so many words. The `payment_id` unique constraint covers the gap.
- **Dodo idempotency on session creation:** The API docs list no `Idempotency-Key` for `POST /checkouts`. The SDK has an idempotency hook, but it is not turned on for this client. A double click can create two sessions, which is harmless because only a paid session grants credits.
- **Pricing page columns:** The pricing page lists Dodo next to an "other providers" column. "Usage-Based Billing ... Included" is read as Dodo's price, and "$1 per Million Events" as the competitor's. The fee numbers above come from the Dodo column and the MoR worked example, which agree.
- **Policy decisions for issue #14:** whether credits from packs expire; how a partial refund maps to credits; whether a balance can go negative after a refund of spent credits, and whether that blocks new runs; what to do on `dispute.opened` compared with `dispute.lost`.
- **Product direction:** `AGENTS.md` says `apps/web`, `apps/api` and `apps/worker` are "left over from an earlier hosted-platform idea that was dropped". This ticket follows map #2, which treats Orca as hosted. The two should be reconciled.
