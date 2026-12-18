import assert from "node:assert/strict";
import test from "node:test";
import {eventFor,transitionOutcome,appendEvent,nextSnoozeCheck,isSnoozed,compareTimestampsNewestFirst} from "../../src/lib/journal";
import {isSafePage} from "../../src/features/play/WinnerModal";

const game = {id:"manual:test", name:"Entry"};
const now = "2026-12-01T02:30:00Z";
test("journal actions keep intent and actual completion separate, ignore repeat feedback and compare absolute times",()=>{
  const choice = eventFor(game,"chosen",now);
  assert.equal(transitionOutcome({},choice), null);
  const playing = transitionOutcome({},eventFor(game,"started",now))!;
  assert.equal(playing.played, undefined);
  assert.equal(playing.attributes?.status,"started");
  const feedback = eventFor(game,"feedback",now,{enjoyed:true});
  const liked = transitionOutcome(playing,feedback)!;
  assert.equal(transitionOutcome(liked,feedback), null);
  assert.equal(transitionOutcome(liked,eventFor(game,"snoozed",now),"2026-12-01T03:00:00+01:00"),null);
  assert.equal(transitionOutcome(liked,eventFor(game,"snoozed",now),"2026-12-01T03:00:00-01:00")?.attributes?.snoozeUntil,"2026-12-01T04:00:00.000Z");
  const completed = transitionOutcome(liked,eventFor(game,"completed",now))!;
  assert.deepEqual(completed.completed,game);
  assert.equal(completed.attributes?.status,undefined);
  assert.equal(completed.attributes?.enjoyed,true);
  assert.equal(appendEvent(Array(1000).fill(choice),feedback).length,1000);
});
test("page actions accept only trusted HTTPS destinations",()=>{
  for (const link of ["file:///private","steam://run/1","https://other.test","https://steamdb.info.test/","https://u@steamdb.info/","https://itch.io/#key"]) assert.equal(isSafePage(link),false);
  assert.equal(isSafePage("https://publisher.itch.io/game"),true);
});


test("snooze scheduler checks elapsed and rolled-back clocks, and repeat feedback renews only on explicit request",()=>{
  const attrs=[{snoozeUntil:"2026-12-02T03:00:02+00:00"}];
  const before=Date.parse("2026-12-02T03:00:00Z");
  assert.equal(nextSnoozeCheck(attrs,before),2001);
  assert.equal(nextSnoozeCheck(attrs,before+5000),60000);
  assert.ok(isSnoozed(attrs[0].snoozeUntil,before));
  assert.ok(!isSnoozed(attrs[0].snoozeUntil,before+2000));
  assert.equal(nextSnoozeCheck([],before),undefined);
  const event=eventFor(game,"feedback",now,{enjoyed:true});
  const previous={attributes:{enjoyed:true}};
  assert.equal(transitionOutcome(previous,event),null);
  assert.equal(transitionOutcome(previous,event,undefined,true)?.attributes?.enjoyed,true);
});

test("restored events order by actual time across offsets",()=>{
 const times=["2026-12-01T04:00:00+02:00","2026-12-01T03:00:00Z","damaged"];
 assert.deepEqual(times.sort(compareTimestampsNewestFirst),["2026-12-01T03:00:00Z","2026-12-01T04:00:00+02:00","damaged"]);
});
