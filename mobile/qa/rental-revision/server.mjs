import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { coolingRevisionFixture, hash } from '../../../test/helpers/rental-revision-fixture.mjs';

test('iPhone resubmits a corrected answer with the original photo and emails V2 once', async t => {
  const fixture = await coolingRevisionFixture(t);
  const actions = [];
  const { promise, resolve, reject } = Promise.withResolvers();
  let started = false;
  let deadline = setTimeout(() => reject(new Error('Simulator did not load the fixture')), 360_000);
  t.after(() => clearTimeout(deadline));
  const server = createServer(async (req, res) => {
    try {
      if (req.url === '/ready') return res.writeHead(204).end();
      if (!started) {
        started = true;
        clearTimeout(deadline);
        console.log('Simulator connected. Starting revision checks.');
        deadline = setTimeout(() => reject(new Error('Revision timed out after ' + actions.join(', '))), 240_000);
      }
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        assert.ok(body.length < 32_768);
      }
      if (req.method === 'POST' && req.url === '/result') {
        res.writeHead(204).end();
        resolve(JSON.parse(body));
        return;
      }
      assert.match(req.url, /^\/api\/trade-rental-inspections(\?workOrderId=job)?$/);
      assert.ok(['GET', 'POST'].includes(req.method));
      if (body) actions.push(JSON.parse(body).action);
      const request = new Request('https://test' + req.url, { method: req.method, body: body || undefined });
      const response = await fixture.route[req.method](request);
      assert.equal(response.status, 200, 'Unexpected response for ' + actions.at(-1));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(await response.text());
    } catch (error) {
      res.writeHead(500).end();
      reject(error);
    }
  });
  server.listen(8197, '127.0.0.1');
  t.after(() => server.close());
  const result = await promise;
  console.log(result);
  assert.ifError(result.error);
  assert.equal(result.platform, 'ios');
  assert.equal(result.hermes, true);
  assert.equal(result.delivered, true);
  assert.deepEqual(result.media, ['photo']);
  assert.deepEqual(actions, ['begin_report_correction', 'save_item', 'save_module_answers', 'complete_module', 'issue_report']);
  assert.equal(fixture.sent.length, 1);
  assert.equal(hash(fixture.objects.get(fixture.originalReport.pdf_object_key)), fixture.originalReport.pdf_sha256);
  const revision = fixture.sql.prepare('SELECT * FROM trade_rental_reports WHERE revision=2').get();
  assert.equal(hash(Buffer.from(fixture.sent[0].attachments[0].content, 'base64')), revision.pdf_sha256);
  const snapshot = JSON.parse(revision.report_snapshot);
  const corrected = snapshot.modules[0].sections[0].items[0];
  assert.equal(corrected.response.reverseCycle1, 'No');
  assert.equal(snapshot.evidence.length, 1);
  assert.equal(snapshot.evidence[0].itemId, corrected.id);
  assert.equal(hash(fixture.objects.get(snapshot.evidence[0].objectKey)), JSON.parse(fixture.originalReport.report_snapshot).evidence[0].originalSha256);
});
