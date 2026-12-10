# Onboard Contractor Portal — optional hosted companion

This is **not a replacement** for the existing Onboard H&S Dashboard or its Contractor Gateway. The internal Dashboard remains the authoritative place to review contractor documentation, arrange induction, and coordinate permits.

## Capabilities

An Onboard administrator creates a short-lived, single-use invitation for one company and a defined work scope, directly through **Contractor Gateway → Generate upload QR** once the managed desktop client and hosted portal are configured. The contractor opens the invitation URL on a phone or computer and submits contact details, a RAMS reference, competence information and supporting PDF/JPG/PNG files. The administrator exports submitted records for review and imports that export using **Contractor Gateway → Import contractor submissions** inside the existing dashboard. Imported records are marked **Awaiting Documents**; no approvals or permits are issued automatically.

## Important prerequisites

**Not yet deployed. No public contractor link exists until IT configures hosting.** This proof-of-concept needs an IT-managed HTTPS domain, a protected Node.js runtime, storage with encrypted disks and backups, privacy/retention rules, logging and monitoring, an independent security review, rate limits at the reverse proxy, and a disaster-recovery plan. Do not expose the process directly to the internet or use it for real contractor personal information or RAMS before these controls are in place.

The Node app binds to `127.0.0.1`, not a public interface. Place an approved HTTPS reverse proxy in front after review; never forward unauthenticated admin routes or place the administrator key in front-end code. Set `CONTRACTOR_PORTAL_ADMIN_KEY` to an unpredictable secret (32+ characters) and `CONTRACTOR_PORTAL_DATA` to a backed-up protected file path.

## Local developer test

```bash
CONTRACTOR_PORTAL_ADMIN_KEY="$(openssl rand -hex 32)" node contractor-portal/server.js
node --test contractor-portal/server.test.js
```

Example administrative request (from an authorised local client, **not** the public web page):

```
curl -X POST http://127.0.0.1:8787/api/admin/invites \
  -H 'Authorization: Bearer YOUR_SECURE_ADMIN_KEY' \
  -H 'Content-Type: application/json' \
  --data '{"company":"Contractor Ltd","work":"Onboard machinery servicing","days":7}'
```

The response includes a token exactly once. The contractor link is `https://YOUR-APPROVED-HOST/invite/TOKEN`. Never publish tokens in project files, screenshots or shared logs. A single token can submit once, and expires automatically.

To obtain completed submissions, authorised administrators use `GET /api/admin/submissions` with the same Bearer header and save the JSON export. Open the H&S Dashboard, select Contractor Gateway, and choose **Import contractor submissions**. Review every document and verify permit, induction, competence and insurance before work begins. The export includes submitted personal information and attachments; store and transfer it using an approved secure method.

## Data boundaries

The external service has **no network connection to the desktop's `records.json`** and exposes no internal risk assessments, staff records, permits or other H&S modules. Import adds records only when the H&S officer explicitly reviews and confirms, ignoring duplicate submission IDs. The legacy separate Contractor Gateway Windows application is superseded by this work and should not be used as the contractor-facing portal.

## Display a scannable contractor upload QR in the existing H&S Dashboard

The Contractor Gateway has a **Generate upload QR** button against each contractor record. The desktop bridge calls the hosted portal's administrator invitation endpoint and creates a QR locally using the bundled QR generator. It never sends invitation links to a third-party QR service.

**Prerequisites (IT/admin setup, not yet completed):**
1. Deploy this contractor portal behind an IT-approved **HTTPS** domain. Configure storage, backups, authentication, monitoring, rate limiting, personal-data retention and security review as described above.
2. Install the Onboard H&S Dashboard **v4.14.0 or later** once; the native IPC portal bridge cannot be delivered by the Refresh Dashboard button alone. Future interface-only updates can use Refresh Dashboard.
3. On the managed Windows computer running the dashboard, provision these environment variables through an approved secret-management mechanism:
   - `ONBOARD_CONTRACTOR_PORTAL_URL` = `https://your-approved-portal-domain`
   - `CONTRACTOR_PORTAL_ADMIN_KEY` = same independent 32+ character administrator key configured for the portal. Never paste this key into the H&S Dashboard UI, a GitHub file, or a contractor invitation.
4. Restart the desktop application after provisioning. Create a contractor record with a company and an exact work scope, click **Generate upload QR**, select 1–30 days, and generate the invitation.
5. The QR opens the contractor-only mobile submission page. The link works **once** and expires; once the contractor uploads RAMS, insurance or certificates, use **Check contractor uploads** in the dashboard to import new submissions as `Awaiting Documents`. Duplicates are ignored.
6. Review actual RAMS and qualifications, insurance validity, induction and required permits before authorising access or work. Document submission alone never grants authorisation.

**Without hosted HTTPS infrastructure and an administrator key configured, the QR button intentionally refuses to issue a link.** A private local Electron file or `localhost` link would not work on a contractor's mobile device. There is no working public invitation until the portal is deployed and verified.

The QR contains a bearer invitation token: display it only to the intended contractor. A copy can be taken by anyone who sees it. Links are single-use and may be revoked through the portal's administrator revoke endpoint.
