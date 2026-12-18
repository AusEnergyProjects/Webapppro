import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { coolingCheck, coolingRevisionFixture, declarations, reportCorrectionFixture as fixture, hash } from './helpers/rental-revision-fixture.mjs';

async function editCooling(f) {
  const draft=await f.post({action:'begin_report_correction',reportId:f.originalReport.id,
    expectedInspectionRevision:f.issued.inspection.revision,reason:'Correct the cooling type'});
  const item=draft.items.find(row=>row.checkKey===coolingCheck.checkKey);
  const moduleId=draft.modules[0].id;
  assert.notEqual(item.id,f.issued.items.find(row=>row.checkKey===item.checkKey).id);
  const edited=await f.post({action:'save_item',moduleId,expectedModuleRevision:draft.modules[0].revision,
    expectedItemRevision:item.revision,...coolingCheck,outcome:'meets',
    response:{applianceType:'Split system',modelIdentified1:'No',reverseCycle1:'No'}});
  return {moduleId,itemId:item.id,edited};
}

test('retained cooling photo survives correction and automatic PDF delivery without a new upload',async t=>{
  const f=await coolingRevisionFixture(t);
  const {moduleId,itemId,edited}=await editCooling(f);
  assert.deepEqual(edited.retainedPhotoItemIds,[itemId]);
  assert.equal(edited.evidence[0].itemId,itemId);
  assert.equal(edited.evidence[0].jobMediaId,'photo');
  const review=await f.post({action:'save_module_answers',moduleId,expectedRevision:edited.modules[0].revision,answers:declarations});
  assert.deepEqual(review.completion[moduleId].blockers,[]);
  const complete=await f.post({action:'complete_module',moduleId,expectedRevision:review.modules[0].revision});
  const submitted=await f.post({action:'issue_report',correctionId:complete.correction.id,
    expectedInspectionRevision:complete.inspection.revision,expectedRecipientEmail:'customer@example.test'});
  assert.equal(submitted.issuedReport.revision,2);
  assert.equal(submitted.reportDelivery.status,'accepted');
  assert.equal(f.sent.length,1);
  const report=f.sql.prepare('SELECT * FROM trade_rental_reports WHERE revision=2').get();
  const before=JSON.parse(f.originalReport.report_snapshot),after=JSON.parse(report.report_snapshot);
  const corrected=after.modules[0].sections[0].items[0];
  assert.equal(before.modules[0].sections[0].items[0].response.applianceType,'No fixed cooling');
  assert.equal(corrected.response.applianceType,'Split system');
  assert.equal(corrected.response.reverseCycle1,'No');
  assert.equal(after.inspection.assessmentDate,before.inspection.assessmentDate);
  assert.equal(after.evidence.length,1);
  const photo=after.evidence[0];
  assert.equal(photo.itemId,corrected.id);
  assert.equal(photo.purpose,'Overview');
  assert.equal(photo.caption,'Living room');
  assert.deepEqual(photo.capture,before.evidence[0].capture);
  assert.notEqual(photo.objectKey,before.evidence[0].objectKey);
  assert.equal(hash(f.objects.get(photo.objectKey)),before.evidence[0].originalSha256);
  assert.equal(hash(f.objects.get(before.evidence[0].objectKey)),before.evidence[0].originalSha256);
  assert.equal(hash(f.objects.get(f.originalReport.pdf_object_key)),f.originalReport.pdf_sha256);
  assert.deepEqual(f.sql.prepare('SELECT * FROM trade_rental_reports WHERE revision=1').get(),f.originalReport);
  assert.equal(f.sql.prepare('SELECT COUNT(*) total FROM trade_crm_job_media').get().total,1);
  const attachment=Buffer.from(f.sent[0].attachments[0].content,'base64');
  assert.equal(hash(attachment),report.pdf_sha256);
  const pdf=await PDFDocument.load(attachment);
  assert.ok(pdf.context.enumerateIndirectObjects().some(([,entry])=>entry.dict?.get(PDFName.of('Subtype'))===PDFName.of('Image')));
});

for(const source of ['removed','different question']) {
  test(`a ${source} photo cannot satisfy corrected cooling evidence even if the phone claims it was retained`,async t=>{
    const f=await coolingRevisionFixture(t,source==='removed'?'cooling':'laundry');
    const {moduleId,itemId,edited}=await editCooling(f);
    const change=source==='removed'
      ? {action:'unlink_evidence',evidenceId:edited.evidence[0].id}
      : {action:'link_evidence',itemId,jobMediaId:'photo',purpose:'Overview'};
    const changed=await f.post({...change,expectedModuleRevision:edited.modules[0].revision});
    assert.ok(!changed.retainedPhotoItemIds.includes(itemId));
    const review=await f.post({action:'save_module_answers',moduleId,expectedRevision:changed.modules[0].revision,answers:declarations});
    const refused=await f.post({action:'complete_module',moduleId,expectedRevision:review.modules[0].revision,retainedPhotoItemIds:[itemId]},409);
    assert.ok(refused.blockers.some(blocker=>blocker.key.includes('Controller switched on or operating indicator')));
    assert.equal(f.sql.prepare('SELECT COUNT(*) total FROM trade_rental_reports').get().total,1);
    assert.equal(f.sent.length,0);
  });
}

test('freshly completed correction issues a downloadable immutable PDF revision and retains the original accepted report',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-10-03T00:00:00Z')});
  const f=await fixture();t.after(()=>f.sql.close());
  const issued=await f.issue();
  assert.equal(issued.revision,2);assert.equal(issued.reportNumber,'RMS-TEST-R2');
  const report=f.sql.prepare('SELECT * FROM trade_rental_reports WHERE id=?').get(issued.reportId);
  const snapshot=JSON.parse(report.report_snapshot);
  assert.equal(snapshot.inspection.assessmentDate,'2026-09-30');
  assert.equal(snapshot.modules[0].answers.recordedAnswer,'Corrected answer');
  assert.equal(snapshot.report.assessmentCorrection.sourceReportId,'original');
  assert.equal(snapshot.report.assessmentCorrection.sourceReportPdfSha256,f.originalReport.pdf_sha256);
  assert.equal(snapshot.report.assessmentCorrection.reason,'Correct the recorded answer');
  const downloaded=await f.api.authenticatedRentalReportPdf({access:f.access,workOrderId:'job',reportId:issued.reportId});
  assert.ok((await PDFDocument.load(downloaded.bytes)).getPageCount()>0);
  assert.equal(hash(downloaded.bytes),report.pdf_sha256);
  if(process.env.RENTAL_CORRECTION_PDF_QA_PATH) fs.writeFileSync(process.env.RENTAL_CORRECTION_PDF_QA_PATH,downloaded.bytes);
  assert.equal((await f.api.authoriseRentalReportToken('original-link.original-secret')).report_id,'original');
  assert.equal((await f.api.authoriseRentalReportToken(new URL(issued.shareUrl).pathname.split('/').at(-1))).report_id,issued.reportId);
  assert.deepEqual(f.sql.prepare("SELECT * FROM trade_rental_inspections WHERE id='inspection'").get(),f.original);
  assert.deepEqual(f.sql.prepare("SELECT * FROM trade_rental_reports WHERE id='original'").get(),f.originalReport);
  assert.deepEqual(f.sql.prepare("SELECT * FROM trade_rental_inspection_modules WHERE id='original-module'").get(),f.originalModule);
  assert.deepEqual(f.sql.prepare("SELECT * FROM trade_rental_report_links WHERE id='original-link'").get(),f.originalLink);
  assert.deepEqual(f.objects.get(f.originalPdfKey),f.originalPdf);assert.ok(!f.deletes.includes(f.originalPdfKey));
  assert.equal(f.sql.prepare("SELECT COUNT(*) total FROM trade_rental_inspection_events WHERE event_type='report_email_accepted'").get().total,1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) total FROM trade_rental_inspection_events WHERE event_type='report_email_requested'").get().total,0);
  assert.equal(f.sql.prepare("SELECT stage FROM trade_work_orders WHERE id='job'").get().stage,'completed');
  assert.equal(f.sql.prepare("SELECT status FROM trade_rental_corrections WHERE id='correction'").get().status,'issued');
  assert.throws(()=>f.sql.prepare("UPDATE trade_rental_correction_items SET public_notes='tampered' WHERE id='item'").run(),/immutable/);
  assert.throws(()=>f.sql.prepare('UPDATE trade_rental_reports SET report_snapshot=? WHERE id=?').run('{}',issued.reportId),/immutable/);
  const history=await f.api.ownerRentalReportPresentation({ownerUid:'owner',inspectionId:'inspection',origin:'https://test',includeSecret:true});
  assert.deepEqual(history.map(row=>row.revision),[2,1]);assert.ok(history.every(row=>row.link?.pdfUrl));
});

test('only explicit Send emails the corrected PDF once and delivery state does not inherit the original accepted receipt',async t=>{
  const f=await fixture();t.after(()=>f.sql.close());
  const issued=await f.issue();
  assert.equal(f.sent.length,0);
  assert.equal(await f.emailApi.rentalReportDeliveryState('owner','inspection'),null);
  const input={access:f.access,workOrderId:'job',inspectionId:'inspection',reportId:issued.reportId,expectedRecipientEmail:'customer@example.test',origin:'https://test'};
  const result=await f.emailApi.emailRentalAssessmentReport(input);
  assert.equal(result.status,'accepted');assert.equal(f.sent.length,1);
  const report=f.sql.prepare('SELECT pdf_sha256 FROM trade_rental_reports WHERE id=?').get(issued.reportId);
  assert.equal(hash(Buffer.from(f.sent[0].attachments[0].content,'base64')),report.pdf_sha256);
  assert.equal((await f.emailApi.rentalReportDeliveryState('owner','inspection')).reportId,issued.reportId);
  assert.equal((await f.emailApi.emailRentalAssessmentReport(input)).status,'accepted');assert.equal(f.sent.length,1);
  assert.equal(f.sql.prepare("SELECT COUNT(*) total FROM trade_rental_inspection_events WHERE report_id='original' AND event_type='report_email_accepted'").get().total,1);
});

for(const scenario of ['stale_revision','missing_fresh_declaration','revoked_access','tampered_source_pdf','source_changed_during_render','credential_changed_during_render']) {
  test(`correction issue rejects ${scenario} and retains the original artifact`,async t=>{
    const f=await fixture();t.after(()=>f.sql.close());
    let patch={};
    if(scenario==='stale_revision')patch={expectedRevision:0};
    if(scenario==='missing_fresh_declaration')f.sql.exec("UPDATE trade_rental_correction_modules SET answers=json_set(answers,'$.assessorDeclaration',json('false')) WHERE id='module'");
    if(scenario==='revoked_access')f.sql.exec("UPDATE trade_team_members SET can_run_reports=0 WHERE id='worker'");
    if(scenario==='tampered_source_pdf')f.objects.set(f.originalPdfKey,new TextEncoder().encode('%PDF-corrupted'));
    if(scenario==='source_changed_during_render')f.hooks.render=async()=>{f.sql.exec("UPDATE trade_work_orders SET revision=revision+1 WHERE id='job'");};
    if(scenario==='credential_changed_during_render')f.hooks.render=async()=>{f.sql.exec("INSERT INTO trade_team_member_credentials(id,owner_uid,team_member_id,status,credential_type,name,credential_number,issuer,jurisdiction,expires_at,file_id,updated_at,rental_gate) VALUES('new-credential','owner','worker','active','training','Updated qualification','Q2','','VIC','','','2026-10-03T00:00:00Z','')");};
    await assert.rejects(f.issue(patch),/CONFLICT|INCOMPLETE|CREDENTIAL|INTEGRITY|CHECK constraint/);
    assert.deepEqual(f.sql.prepare("SELECT * FROM trade_rental_inspections WHERE id='inspection'").get(),f.original);
    assert.deepEqual(f.sql.prepare("SELECT * FROM trade_rental_reports WHERE id='original'").get(),f.originalReport);
    assert.equal(f.sql.prepare("SELECT COUNT(*) total FROM trade_rental_reports WHERE status='issued'").get().total,1);
    assert.ok(!f.deletes.includes(f.originalPdfKey));
  });
}

test('concurrent correction issue cannot emit a second report while the claimed draft renders',async t=>{
  const f=await fixture();t.after(()=>f.sql.close());
  let started,release;const waiting=new Promise(resolve=>{started=resolve;});const pause=new Promise(resolve=>{release=resolve;});
  f.hooks.render=async()=>{started();await pause;};
  const first=f.issue();await waiting;
  await assert.rejects(f.issue(),/MUTATION_CONFLICT|ISSUING/);
  release();const issued=await first;
  assert.equal(issued.revision,2);assert.equal(f.sql.prepare("SELECT COUNT(*) total FROM trade_rental_reports WHERE status='issued'").get().total,2);
});

test('assessment correction triggers and actual issue statements compile within the deployed D1 expression-depth limit',async t=>{
  const f=await fixture();t.after(()=>f.sql.close());
  const probes=[];f.hooks.beforeBatch=statements=>{for(const statement of statements)probes.push({sql:statement.query,values:statement.values});};
  await f.issue();
  const schema=f.sql.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY rowid").all();
  const python=process.env.TLINK_SQLITE_DEPTH_PYTHON||(process.platform==='win32'?join(homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe'):'python3');
  const script=String.raw`import json,sqlite3,sys
fixture=json.load(sys.stdin)
db=sqlite3.connect(':memory:')
db.setlimit(sqlite3.SQLITE_LIMIT_EXPR_DEPTH,100)
for row in fixture['schema']: db.execute(row['sql'])
for probe in fixture['probes']: db.execute('EXPLAIN '+probe['sql'],probe['values']).fetchall()
print(len(fixture['probes']))`;
  const run=spawnSync(python,['-c',script],{input:JSON.stringify({schema,probes}),encoding:'utf8',timeout:10000});
  assert.ifError(run.error);assert.equal(run.status,0,run.stderr);assert.ok(Number(run.stdout)>=10);
});
