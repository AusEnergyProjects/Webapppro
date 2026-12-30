import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Miniflare } from "miniflare";
import { PDFDocument } from "pdf-lib";
import { migratedDataforceSqlite } from "./helpers/trade-dataforce-database.mjs";

// Local recovery rehearsal only. No production bindings, secrets or customer data.
const key = "team/alpha/member-a/training.pdf";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function seed(db, pdf) {
  const now = "2026-05-01T00:00:00.000Z";
  db.prepare(`INSERT INTO customer_accounts
    (firebase_uid,email,display_name,consent_version,consent_at,created_at,updated_at)
    VALUES ('customer','customer@example.invalid','Test customer','1',?,?,?)`).run(now, now, now);
  db.prepare(`INSERT INTO customer_consent_receipts
    (id,firebase_uid,purpose,notice_version,granted_at,withdrawn_at,created_at)
    VALUES ('receipt','customer','updates','1',?,'2026-05-02T00:00:00.000Z',?)`).run(now, now);
  db.prepare(`INSERT INTO trade_team_members
    (id,owner_uid,member_uid,email,display_name,status,job_scope,can_send_quotes,invited_at,created_at,updated_at)
    VALUES ('member-a','alpha','worker','worker@example.invalid','Test worker','active','own',1,?,?,?)`).run(now, now, now);
  db.prepare(`INSERT INTO trade_mobile_devices
    (id,owner_uid,actor_uid,member_id,device_id,platform,app_version,status,registered_at,last_seen_at,revoked_at,updated_at)
    VALUES ('device','alpha','worker','member-a','phone','android','1.0.0','revoked',?,?,?,?)`).run(now, now, now, now);
  const job = db.prepare(`INSERT INTO trade_work_orders
    (id,firebase_uid,partner_type,work_number,title,assignee_member_id,created_at,updated_at)
    VALUES (?,?,'installer','J-001',?,?,?,?)`);
  job.run("job-a", "alpha", "Alpha job", "member-a", now, now);
  job.run("job-b", "beta", "Beta job", "", now, now);
  db.prepare(`INSERT INTO trade_team_member_files
    (id,owner_uid,team_member_id,category,file_name,content_type,size_bytes,sha256,object_key,status,uploaded_by_uid,created_at,updated_at)
    VALUES ('file','alpha','member-a','training','training.pdf','application/pdf',?,?,?,'active','alpha',?,?)`)
    .run(pdf.length, sha256(pdf), key, now, now);
}

async function verifyDocument(db, bucket) {
  const file = db.prepare(`SELECT object_key,size_bytes,sha256 FROM trade_team_member_files
    WHERE owner_uid='alpha' AND team_member_id='member-a' AND status='active'`).get();
  assert.equal(file.object_key, key);
  const object = await bucket.get(file.object_key);
  assert.ok(object, "Missing team document");
  const bytes = new Uint8Array(await object.arrayBuffer());
  assert.equal(bytes.length, file.size_bytes);
  assert.equal(sha256(bytes), file.sha256, "Document checksum mismatch");
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
}

test("recover an AEA and TLink snapshot and its separately backed up document", async t => {
  const dir = mkdtempSync(join(tmpdir(), "aea-recovery-"));
  const snapshot = join(dir, "snapshot.sqlite");
  const restored = join(dir, "restored.sqlite");
  const runtime = new Miniflare({
    modules: true, script: "export default {}", compatibilityDate: "2026-05-01",
    r2Buckets: ["SOURCE", "ARCHIVE", "RESTORED"], port: 0,
  });
  t.after(async () => {
    rmSync(dir, { recursive: true, force: true });
    await runtime.dispose();
  });
  const source = await runtime.getR2Bucket("SOURCE");
  const archive = await runtime.getR2Bucket("ARCHIVE");
  const target = await runtime.getR2Bucket("RESTORED");
  const document = await PDFDocument.create();
  document.addPage().drawText("Synthetic training record");
  const pdf = await document.save();
  await source.put(key, pdf);
  const { sqlite } = migratedDataforceSqlite();
  try {
    seed(sqlite, pdf);
    sqlite.prepare("VACUUM INTO ?").run(snapshot);
    const original = await source.get(key);
    await archive.put(key, await original.arrayBuffer());
  } finally {
    sqlite.close();
  }
  await source.delete(key);
  assert.equal(await source.head(key), null);

  copyFileSync(snapshot, restored);
  const db = new DatabaseSync(restored, { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    const receipt = db.prepare(`SELECT r.withdrawn_at FROM customer_accounts a
      JOIN customer_consent_receipts r ON a.firebase_uid=r.firebase_uid
      WHERE a.firebase_uid='customer' AND r.purpose='updates'`).get();
    assert.equal(receipt.withdrawn_at, "2026-05-02T00:00:00.000Z");
    const jobs = db.prepare(`SELECT w.title,m.job_scope,m.can_send_quotes,m.can_manage_team,d.status
      FROM trade_work_orders w LEFT JOIN trade_team_members m ON m.owner_uid=w.firebase_uid AND m.id=w.assignee_member_id
      LEFT JOIN trade_mobile_devices d ON d.owner_uid=m.owner_uid AND d.member_id=m.id
      WHERE w.work_number='J-001' ORDER BY w.firebase_uid`).all();
    assert.deepEqual(jobs.map(row => Object.values(row)), [
      ["Alpha job", "own", 1, 0, "revoked"],
      ["Beta job", null, null, null, null],
    ]);

    await assert.rejects(verifyDocument(db, target), /Missing team document/);
    const saved = await archive.get(key);
    const bytes = new Uint8Array(await saved.arrayBuffer());
    const damaged = bytes.slice();
    damaged[0] ^= 1;
    await target.put(key, damaged);
    await assert.rejects(verifyDocument(db, target), /Document checksum mismatch/);
    await target.put(key, bytes);
    await verifyDocument(db, target);
  } finally {
    db.close();
  }
});
