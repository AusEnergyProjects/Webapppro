import test from 'node:test';
import assert from 'node:assert/strict';
import { closeOutJobs } from '../src/lib/schedule.ts';
import { draftWorkNote } from '../src/lib/work-note.ts';

test('only explicit leading durations turn into draft minutes and work notes', () => {
  assert.deepEqual(draftWorkNote('45 minutes, replaced inlet valve'), {minutes:45,note:'replaced inlet valve'});
  assert.deepEqual(draftWorkNote('1 hour and 20 mins changed filter'), {minutes:80,note:'changed filter'});
  for(const input of ['2 units installed', '25 hours pump', '1h 65m repair', '0 minutes repair', 'inspect after 30 minutes', '40 minutes']) {
    assert.equal(draftWorkNote(input),undefined);
  }
});

test('day review groups open work by job and excludes cancelled and future work', () => {
  const now=new Date(2026,11,28,17);
  const job={id:'a',stage:'scheduled',scheduledStart:'2026-12-28',appointmentStatus:'scheduled',openIssues:1,
    tasks:[{status:'pending',dueAt:'2026-12-28T10:00:00'}],forms:[{status:'draft'},{status:'complete'}]};
  const result=closeOutJobs([job,{...job,id:'b',stage:'completed',updatedAt:'',completedAt:''},
    {...job,id:'c',lifecycleStatus:'cancelled'}, {...job,id:'d',tasks:[],scheduledStart:'2026-12-29'}],now);
  assert.equal(result.visits,2);
  assert.equal(result.finished,1);
  assert.equal(result.attention.length,1);
  assert.equal(result.attention[0].reason,'1 task due · 1 unfinished form · 1 open issue');
});
