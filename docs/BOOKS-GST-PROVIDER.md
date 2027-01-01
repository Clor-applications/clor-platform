# Books GST integration

## Provider and scope

Quicko Infosoft is on [GSTN’s GSP list](https://www.gstn.org.in/empanelled-gsps). The [Sandbox GST service](https://developer.sandbox.co.in/api-reference/gst/overview) provides a single integration for GSTIN search, IRN registration and cancellation, e-way bills by IRN, and taxpayer statement retrieval. CLOR needs ASP onboarding with Quicko. Before committing to production, confirm pricing per call, limits, support, data retention, the onboarding process for each customer and termination terms. [Test and live access are separate](https://developer.sandbox.co.in/guides/developer-resources/environments). A free test account does not cover live usage.

[IRIS IRP 6](https://einvoice6.gst.gov.in/content/e-invoice-apis-for-solution-providers/) offers free core e-invoice APIs after onboarding and testing. Consider it for invoice volume if required. IRIS is not wired into this change. Existing NIC and custom gateway options remain available.

## Safe setup

1. Use a company-controlled [Sandbox account](https://accounts.sandbox.co.in/signup). Under [Console](https://console.sandbox.co.in) → Settings → API Keys, generate the test credentials. Assign only a disposable test company with provider-approved sample GSTINs.
2. Set the following on the API server through the deployment secret manager. Never put credentials in Books browser settings, a public repository, screenshots or chat. Redact outbound request URLs at any monitoring proxy. The provider requires the one-time code in its verification query string.
3. For a test server use `BOOKS_GST_MODE=SANDBOX` and the corresponding test credentials. The server rejects test keys in a production runtime and live keys in a development runtime. Keep test records in a separate database. Test invoices can receive simulated IRNs in that database.
4. Enable GST and e-invoicing for the test company. In Books e-invoice settings select Quicko GSP, select testing mode, enter the assigned test GSTIN and e-invoice API user and password, save and test. Use the separate GST portal username only for reading returns. [The e-invoice API user is mapped to Quicko](https://developer.sandbox.co.in/api-reference/gst/compliance/guides/e-invoice/authentication/create_api_credentials).
5. Check the full flow below with the provider. Only then consider switching to production after onboarding, per-company approval and verification of the production secret configuration. Keep automatic registration off during initial checks. Changing a gateway or mode requires entering fresh credentials and testing again.

| Server setting | Value |
|---|---|
| BOOKS_GST_MODE | SANDBOX or PRODUCTION |
| BOOKS_GST_ORGS | Comma-separated internal organisation IDs. No wildcards. |
| BOOKS_GST_KEY | Provider key with the matching key_test or key_live prefix |
| BOOKS_GST_SECRET | Matching provider secret |

## Acceptance checks

- Compare a registered test taxpayer with the expected business name and address. Without a configured provider Books can derive PAN and state locally. A derived response does not prove GST registration.
- Use an issued B2B test invoice. Check the signed QR, acknowledgement and IRN. Confirm an attempted repeat is refused. Generate an e-way bill with transport details. Verify the number and validity on the portal. Exercise cancellation on a separate eligible test document.
- In Reports → GST choose a registration and a month. Open GSTR-1, GSTR-3B or GST Reconciliation. Request a code and retrieve the corresponding summary, return details or GSTR-2B statement. This requires Compliance access, permission to export the relevant report and access to every branch under that GSTIN. Each retrieval uses a fresh code. Compare downloaded totals and supplier lines with the provider’s statement.
- GSTR-2B matching covers B2B invoices. Check mismatches, credit notes and input credit eligibility separately. Use the manual download workflow for split statements. No tax return upload, signing, filing or payment is performed by these routes. Record an ARN only after independently confirming filing.
- Confirm that a wrong GSTIN, wrong period, blocked company, expired code and rejected provider login produce errors. During an uncertain submission check the portal before repeating it.

## Operating limits

The e-invoice credential set belongs to one GSTIN per company. An invoice for another seller GSTIN is refused. Recheck credentials and any unresolved IRNs before changing registration. Remove an organisation from BOOKS_GST_ORGS and restart the API workers to disable Quicko access. Review any separate legacy GSTIN lookup configuration and prior settings before switching providers. Disabling a connection does not undo a portal action.

The [Sandbox GST API specification](https://developer.sandbox.co.in/api-reference/gst/compliance/openapi.json) defines the upstream contract. Keep the credentials for provider access, taxpayer OTP and e-invoicing separate. Local tests simulate these responses. They cannot demonstrate acceptance by GSTN.
