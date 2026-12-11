# Onboard Contractor Portal — optional hosted companion

This is **not a replacement** for the existing Onboard H&S Dashboard or its Contractor Gateway. The internal Dashboard remains the authoritative place to review contractor documentation, arrange induction, and coordinate permits.

## Capabilities

An Onboard administrator creates a short-lived, single-use invitation for one company and a defined work scope. The contractor opens the invitation URL on a phone or computer and submits contact details, a RAMS reference, competence information and supporting PDF/JPG/PNG files. The administrator exports submitted records for review and imports that export using **Contractor Gateway → Import contractor submissions** inside the existing dashboard. Imported records are marked **Awaiting Documents**; no approvals or permits are issued automatically.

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

## Operator workflow (after approved HTTPS deployment)

1. Configure `CONTRACTOR_PORTAL_PUBLIC_URL=https://your-approved-portal-domain/` in the **administrator's local shell**, alongside the private `CONTRACTOR_PORTAL_ADMIN_KEY`. Never place that key in the browser, desktop dashboard, GitHub, contractor emails or shared screenshots.
2. On the **portal server or its restricted administrator workstation**, run:

   ```powershell
   node contractor-portal/admin-cli.js invite "ABC Maintenance" "Corrugator servicing" 7
   ```

   The command returns a **single-use HTTPS contractor upload link**. It only contacts the local administrator API, not the public website. Use Contractor Gateway → find contractor → **QR Upload** → paste the link → **Save link and show QR**. You can also **Copy link** for email, or print the QR. Never send the full H&S Dashboard URL.
3. The contractor opens the link on a phone/computer, confirms the work scope, enters their representative's details and uploads RAMS, insurance and competence documents. They must acknowledge that submitting documentation does not authorise work. A completed invitation cannot be reused.
4. From the protected portal administrator workstation run:

   ```powershell
   node contractor-portal/admin-cli.js export contractor-submissions.json
   ```

   The file contains names, contact details and supporting documents: **treat it as sensitive company information**. Use your company's approved secure transfer. In the existing H&S Dashboard open Contractor Gateway → **Import contractor submissions**, select the export, check the count and confirm. New submissions are saved **Awaiting Documents**, with categories on their attached files.
5. Review RAMS, insurance, competence, induction and work permits independently; record the approved status only after Onboard's actual authorisation process is complete. This prototype does not auto-approve or automatically sync submissions.

These CLI commands intentionally prevent the administrator key being stored in browser code or contractor-generated links. The portal's protected API must remain reachable only through an authenticated administrator channel; a public reverse proxy should block `/api/admin/*`.

## Developer / deployment limitations

The current implementation uses a **single Node.js process** and a local JSON file, not a multi-instance cloud database. Only deploy on a **single-instance service with persistent encrypted storage**. Ephemeral/serverless hosts could lose contractor documents. It needs IT review for access control, vulnerability scanning and malware scanning of uploaded files, DPA/GDPR retention and deletion, encrypted backups, recovery, HTTPS and abuse/rate limiting before live use. Do not upload actual contractor data while testing.

The portal itself does not send invitation emails, and it does not automatically push documents into the H&S Dashboard. The public upload link must not be described as live before an approved HTTPS deployment exists.

## Data boundaries

The external service has **no network connection to the desktop's `records.json`** and exposes no internal risk assessments, staff records, permits or other H&S modules. Import adds records only when the H&S officer explicitly reviews and confirms, ignoring duplicate submission IDs. The legacy separate Contractor Gateway Windows application is superseded by this work and should not be used as the contractor-facing portal.
